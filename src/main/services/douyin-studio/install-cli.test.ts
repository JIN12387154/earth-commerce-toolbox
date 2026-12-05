import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { installWindowsCliPackage } from './install-cli'

const regular = Buffer.from('UEsDBBQAAAAIAAAAIQAtntVyBwAAAEAAAAATAAAAZG91eWluLW9wZW4tY2xpLmV4ZfONYqAIAABQSwECFAMUAAAACAAAACEALZ7VcgcAAABAAAAAEwAAAAAAAAAAAAAA7YEAAAAAZG91eWluLW9wZW4tY2xpLmV4ZVBLBQYAAAAAAQABAEEAAAA4AAAAAAA=', 'base64')
const duplicate = Buffer.from('UEsDBBQAAAAIAAAAIQAtntVyBwAAAEAAAAATAAAAZG91eWluLW9wZW4tY2xpLmV4ZfONYqAIAABQSwMEFAAAAAgAAAAhAC2e1XIHAAAAQAAAABMAAABkb3V5aW4tb3Blbi1jbGkuZXhl841ioAgAAFBLAQIUAxQAAAAIAAAAIQAtntVyBwAAAEAAAAATAAAAAAAAAAAAAADtgQAAAABkb3V5aW4tb3Blbi1jbGkuZXhlUEsBAhQDFAAAAAgAAAAhAC2e1XIHAAAAQAAAABMAAAAAAAAAAAAAAO2BOAAAAGRvdXlpbi1vcGVuLWNsaS5leGVQSwUGAAAAAAIAAgCCAAAAcAAAAAAA', 'base64')
const symlink = Buffer.from('UEsDBBQAAAAIAAAAIQAwCe3bDgAAAAwAAAATAAAAZG91eWluLW9wZW4tY2xpLmV4ZStKTcksSk0u0UutSAUAUEsBAhQDFAAAAAgAAAAhADAJ7dsOAAAADAAAABMAAAAAAAAAAAAAAO2hAAAAAGRvdXlpbi1vcGVuLWNsaS5leGVQSwUGAAAAAAEAAQBBAAAAPwAAAAAA', 'base64')
const version = '1.0.6'
const fileName = 'douyin-open-cli-' + version + '-windows-amd64.zip'

function mockRelease(archive: Buffer, checksum?: string) {
  return vi.fn(async (url: string) => {
    if (url === 'https://open.douyin.com/api/douyin/v1/cli/version/')
      return Response.json({ data: { latest_version: version } })
    if (url.endsWith('/SHA256SUMS-' + version))
      return new Response(checksum ?? createHash('sha256').update(archive).digest('hex') + '  ' + fileName)
    if (url.endsWith('/' + fileName)) return new Response(new Uint8Array(archive))
    throw new Error('Unexpected request: ' + url)
  })
}

describe.runIf(process.platform === 'win32' && !!process.env.SystemRoot)('Windows Douyin CLI installation', () => {
  const tar = join(process.env.SystemRoot!, 'System32', 'tar.exe')
  let root: string
  let destination: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'earth-cli-test-'))
    destination = join(root, 'douyin-open-cli', 'bin', 'installed-fixture')
  })

  afterEach(async () => {
    const bin = dirname(destination)
    await rm(destination, { force: true })
    await rmdir(bin).catch(() => undefined)
    await rmdir(dirname(bin)).catch(() => undefined)
    await rmdir(root)
  })

  test('verifies and extracts only the executable with Windows tar and cleans the temporary files', async () => {
    const fetcher = mockRelease(regular)
    await installWindowsCliPackage(destination, tar, fetcher)
    expect(await readFile(destination)).toEqual(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(62)]))
    expect(await readdir(dirname(destination))).toEqual(['installed-fixture'])
    expect(fetcher.mock.calls.map(([url]) => new URL(url).protocol)).toEqual(['https:', 'https:', 'https:'])
  })

  test('does not access the network or modify an existing CLI', async () => {
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, 'existing file')
    const fetcher = mockRelease(regular)
    await installWindowsCliPackage(destination, tar, fetcher)
    expect(fetcher).not.toHaveBeenCalled()
    expect(await readFile(destination, 'utf8')).toBe('existing file')
  })

  test('rejects the wrong checksum', async () => {
    await expect(
      installWindowsCliPackage(destination, tar, mockRelease(regular, '0'.repeat(64) + '  ' + fileName))
    ).rejects.toThrow('校验失败')
    expect(await readdir(dirname(destination))).toEqual([])
  })

  test('rejects a release manifest with two checksum entries for the Windows archive', async () => {
    const line = createHash('sha256').update(regular).digest('hex') + '  ' + fileName
    const fetcher = mockRelease(regular, line + '\n' + line)
    await expect(installWindowsCliPackage(destination, tar, fetcher)).rejects.toThrow('唯一')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  test.each([['duplicate entries', duplicate], ['a symbolic link', symlink]])('rejects %s', async (_label, archive) => {
    await expect(installWindowsCliPackage(destination, tar, mockRelease(archive))).rejects.toThrow()
    expect(await readdir(dirname(destination))).toEqual([])
  })
})
