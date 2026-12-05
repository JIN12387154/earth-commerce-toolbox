import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DouyinCliVault } from './cli-vault'
import { allowedCreatorNavigation, creatorPage, creatorPartition } from './pages'
import { CreatorAccountStore } from './store'

let temporary: string

beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'earth-creator-test-'))
})

afterEach(async () => {
  await rm(temporary, { recursive: true, force: true })
})

function makeProfiles(): { path: string; store: CreatorAccountStore; a: string; b: string } {
  const path = join(temporary, 'profiles.json')
  const store = new CreatorAccountStore(path)
  const a = store.create({ name: '美妆', style: '经验分享' }).brands[1].id
  const b = store.create({ name: '家居', style: '' }).brands[2].id
  return { path, store, a, b }
}

describe('creator account identity', () => {
  it('keeps the owner default and persists the selected industry and separate platform labels', () => {
    const { path, store, a, b } = makeProfiles()
    expect(store.list().activeId).toBe('owner')
    store.setLabel({ brandId: a, platform: 'douyin', label: '美妆抖音' })
    store.setLabel({ brandId: a, platform: 'kuaishou', label: '美妆快手' })
    store.setLabel({ brandId: b, platform: 'douyin', label: '家居抖音' })
    store.switchTo(a)
    const state = new CreatorAccountStore(path).list()
    expect(state.activeId).toBe(a)
    expect(state.brands.map((brand) => brand.labels)).toEqual([
      {},
      { douyin: '美妆抖音', kuaishou: '美妆快手' },
      { douyin: '家居抖音' }
    ])
    expect(creatorPartition(a, 'douyin')).toBe(creatorPartition(state.activeId, 'douyin'))
    expect(
      new Set([
        creatorPartition('owner', 'douyin'),
        creatorPartition(a, 'douyin'),
        creatorPartition(b, 'douyin'),
        creatorPartition(a, 'kuaishou')
      ]).size
    ).toBe(4)
  })

  it('rejects missing and stale identities and releases the switch lock on failure', async () => {
    const { store, a } = makeProfiles()
    expect(() => store.requireActive(undefined)).toThrow('重新发起')
    let fail!: () => void
    const lease = store.withActive('owner', async (brand) => {
      expect(brand.id).toBe('owner')
      await new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error('offline'))
      })
    })
    expect(() => store.switchTo(a)).toThrow('正在进行')
    fail()
    await expect(lease).rejects.toThrow('offline')
    expect(store.switchTo(a).activeId).toBe(a)
    await expect(store.withActive('owner', async () => 'unsafe')).rejects.toThrow('重新发起')
  })

  it('allows configured creator and authentication pages while blocking unrelated origins', () => {
    expect(allowedCreatorNavigation('douyin', creatorPage('douyin', 'publish', 'images'))).toBe(
      true
    )
    expect(allowedCreatorNavigation('bilibili', 'https://passport.bilibili.com/login')).toBe(true)
    expect(allowedCreatorNavigation('douyin', 'https://creator.douyin.com.example/login')).toBe(
      false
    )
    expect(allowedCreatorNavigation('douyin', 'https://cp.kuaishou.com/')).toBe(false)
    expect(allowedCreatorNavigation('douyin', 'file:///C:/local')).toBe(false)
  })
})

describe('isolated CLI credentials', () => {
  function createVault(): { vault: DouyinCliVault; runtime: string; archives: string } {
    const key = randomBytes(32)
    const runtime = join(temporary, 'runtime')
    const archives = join(temporary, 'vaults')
    const vault = new DouyinCliVault(runtime, archives, {
      encrypt: (value) => {
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, nonce)
        const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
        return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
      },
      decrypt: (value) => {
        const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
        cipher.setAuthTag(value.subarray(12, 28))
        return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8')
      }
    })
    return { vault, runtime, archives }
  }

  it('isolates credential archives and removes plaintext after errors or successful invocations', async () => {
    const { a, b } = makeProfiles()
    const { runtime, archives, vault } = createVault()
    const credential = 'first-brand-private-credential'
    await expect(
      vault.withProfile(a, async (dir) => {
        await writeFile(join(dir, 'auth', 'credentials.json'), credential)
        throw new Error('offline')
      })
    ).rejects.toThrow('offline')
    expect(await readdir(runtime)).toEqual([])
    const encrypted = await readFile(join(archives, a + '.vault'))
    expect(encrypted.includes(credential)).toBe(false)
    expect(encrypted.includes(Buffer.from(credential).toString('base64'))).toBe(false)
    await vault.withProfile(b, async (dir) => expect(await readdir(join(dir, 'auth'))).toEqual([]))
    await vault.withProfile(a, async (dir) => {
      expect(await readFile(join(dir, 'auth', 'credentials.json'), 'utf8')).toBe(credential)
      await expect(vault.withProfile(a, async () => {})).rejects.toThrow('正在使用')
    })
    await expect(vault.withProfile('owner', async () => {})).rejects.toThrow('无效')
    await vault.cleanup()
    await expect(readdir(runtime)).rejects.toThrow()
  })

  it('keeps QR session material in memory until confirmation and discards expired sessions', async () => {
    const { a } = makeProfiles()
    const { vault, runtime, archives } = createVault()
    await vault.withProfile(
      a,
      async (dir) => {
        await writeFile(join(dir, 'auth', 'pending'), 'pending-token')
        await writeFile(join(dir, 'temp', 'qr.png'), 'temporary-qr')
      },
      { resume: false, pending: () => ({ expires: Date.now() - 1 }) }
    )
    await expect(
      vault.withProfile(a, async () => {}, { resume: true, pending: () => null })
    ).rejects.toThrow('二维码已过期')
    await expect(readdir(archives)).rejects.toThrow()
    await vault.withProfile(
      a,
      async (dir) => {
        expect(await readdir(join(dir, 'auth'))).toEqual([])
        await writeFile(join(dir, 'auth', 'pending'), 'next-token')
        await writeFile(join(dir, 'temp', 'qr.png'), 'temporary-qr')
      },
      { resume: false, pending: () => ({ expires: Date.now() + 60_000 }) }
    )
    expect(await readdir(runtime)).toEqual([])
    await vault.withProfile(a, async (dir) => {
      expect(await readdir(join(dir, 'auth'))).toEqual([])
    })
    await vault.withProfile(
      a,
      async (dir) => {
        expect(await readFile(join(dir, 'auth', 'pending'), 'utf8')).toBe('next-token')
        expect(await readFile(join(dir, 'temp', 'qr.png'), 'utf8')).toBe('temporary-qr')
        await rm(join(dir, 'auth', 'pending'))
        await writeFile(join(dir, 'auth', 'credentials.json'), 'authorized')
      },
      { resume: true, pending: () => null }
    )
    await vault.withProfile(a, async (dir) => {
      expect(await readdir(join(dir, 'auth'))).toEqual(['credentials.json'])
      expect(await readdir(join(dir, 'temp'))).toEqual([])
    })
    await vault.cleanup()
  })
})
