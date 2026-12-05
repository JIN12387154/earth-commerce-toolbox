import { randomUUID } from 'node:crypto'
import {
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { OWNER_CREATOR_ID } from '../../../shared/creator-accounts'
import { isBrandId } from './store'

const scopeDirs = ['auth', 'config', 'temp'] as const
const maxArchiveBytes = 4 * 1024 * 1024
const maxFiles = 64
const safeRelativePath = /^(auth|config|temp)(\/[A-Za-z0-9_.-]+)+$/

interface Encryption {
  encrypt(plaintext: string): Buffer
  decrypt(ciphertext: Buffer): string
}
interface ArchivedFile {
  path: string
  data: string
}
interface PendingLogin {
  files: string
  expires: number
  timer: NodeJS.Timeout
}
interface LoginStep<T> {
  resume: boolean
  pending: (result: T) => { expires: number | null } | null
}

function absent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

function safePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    safeRelativePath.test(path) &&
    path.length <= 220 &&
    !path.split('/').some((part) => part === '..' || part === '.')
  )
}

async function removeTree(path: string, parent: string): Promise<void> {
  const rel = relative(parent, path)
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
    throw new Error('抖音 CLI 临时目录无法核对。')
  await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

function contentsOf(serialized: string): ArchivedFile[] {
  if (serialized.length > 2 * maxArchiveBytes) throw new Error()
  const files: unknown = JSON.parse(serialized)
  if (!Array.isArray(files) || files.length > maxFiles) throw new Error()
  let bytes = 0
  const names = new Set<string>()
  for (const file of files) {
    if (
      !file ||
      !safePath(file.path) ||
      typeof file.data !== 'string' ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data) ||
      file.data.length % 4 !== 0 ||
      names.has(file.path.toLowerCase())
    )
      throw new Error()
    names.add(file.path.toLowerCase())
    bytes += Buffer.byteLength(file.data, 'base64')
  }
  if (bytes > maxArchiveBytes) throw new Error()
  return files as ArchivedFile[]
}

async function snapshot(root: string, includeTemp: boolean): Promise<string> {
  const files: ArchivedFile[] = []
  let bytes = 0
  async function walk(folder: string): Promise<void> {
    const children = await readdir(join(root, folder), { withFileTypes: true })
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = folder + '/' + child.name
      if (!safePath(path)) throw new Error()
      if (child.isDirectory()) await walk(path)
      else {
        if (!child.isFile() || files.length >= maxFiles) throw new Error()
        const target = join(root, path)
        bytes += (await stat(target)).size
        if (bytes > maxArchiveBytes) throw new Error()
        files.push({ path, data: (await readFile(target)).toString('base64') })
      }
    }
  }
  for (const folder of scopeDirs) {
    if (folder !== 'temp' || includeTemp) await walk(folder)
  }
  const serialized = JSON.stringify(files)
  contentsOf(serialized)
  return serialized
}

async function replaceCiphertext(path: string, ciphertext: Buffer): Promise<void> {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(dirname(path), { recursive: true })
    const file = await open(temporary, 'wx', 0o600)
    try {
      await file.writeFile(ciphertext)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export class DouyinCliVault {
  private ready: Promise<void> | undefined
  private readonly inUse = new Set<string>()
  private readonly pending = new Map<string, PendingLogin>()

  constructor(
    private readonly runtimeRoot: string,
    private readonly archiveRoot: string,
    private readonly encryption: Encryption,
    private readonly protectRuntimeRoot?: (path: string) => Promise<void>
  ) {}

  initialize(): Promise<void> {
    return (this.ready ??= this.prepareRuntimeRoot())
  }

  private async prepareRuntimeRoot(): Promise<void> {
    await removeTree(this.runtimeRoot, dirname(this.runtimeRoot))
    if (this.protectRuntimeRoot) {
      await mkdir(this.runtimeRoot, { recursive: true })
      await this.protectRuntimeRoot(this.runtimeRoot)
    }
  }

  async cleanup(): Promise<void> {
    await this.initialize()
    if (this.inUse.size) throw new Error('抖音 CLI 仍有调用正在清理。')
    for (const id of this.pending.keys()) this.clearPending(id)
    await removeTree(this.runtimeRoot, dirname(this.runtimeRoot))
  }

  private clearPending(brandId: string): void {
    const pending = this.pending.get(brandId)
    if (pending) clearTimeout(pending.timer)
    this.pending.delete(brandId)
  }

  private rememberPending(brandId: string, files: string, expiry: number | null): void {
    const now = Date.now()
    const expires = Math.min(
      expiry ?? this.pending.get(brandId)?.expires ?? now + 300_000,
      now + 900_000
    )
    this.clearPending(brandId)
    if (expires <= now) return
    const timer = setTimeout(() => this.clearPending(brandId), expires - now)
    timer.unref()
    this.pending.set(brandId, { files, expires, timer })
  }

  private async removeProfileWorkspace(root: string, brandId: string): Promise<void> {
    try {
      await removeTree(root, this.runtimeRoot)
    } catch {
      throw new Error('抖音 CLI 的临时授权文件无法清理，请关闭工具箱后重试。')
    } finally {
      this.inUse.delete(brandId)
    }
  }

  async withProfile<T>(
    brandId: string,
    run: (workspace: string) => Promise<T>,
    login?: LoginStep<T>
  ): Promise<T> {
    if (!isBrandId(brandId) || brandId === OWNER_CREATOR_ID) throw new Error('抖音授权档案无效。')
    if (this.inUse.has(brandId)) throw new Error('当前行业的抖音授权正在使用。')
    const pending = this.pending.get(brandId)
    if (login?.resume && (!pending || pending.expires <= Date.now())) {
      this.clearPending(brandId)
      throw new Error('二维码已过期或未开始，请重新获取。')
    }
    this.inUse.add(brandId)
    const root = join(this.runtimeRoot, brandId)
    const archive = join(this.archiveRoot, brandId + '.vault')
    let plain = '[]'
    try {
      await this.initialize()
      try {
        const encrypted = await readFile(archive).catch((error: unknown) => {
          if (absent(error)) return null
          throw error
        })
        if (encrypted) plain = this.encryption.decrypt(encrypted)
        const files = contentsOf(login?.resume && pending ? pending.files : plain)
        for (const folder of scopeDirs) await mkdir(join(root, folder), { recursive: true })
        for (const file of files) {
          const filepath = join(root, file.path)
          await mkdir(dirname(filepath), { recursive: true })
          await writeFile(filepath, Buffer.from(file.data, 'base64'), { flag: 'wx', mode: 0o600 })
        }
      } catch {
        throw new Error('当前行业的抖音授权文件无法安全读取。')
      }
      const capture = async (includeTemp: boolean): Promise<string> => {
        try {
          return await snapshot(root, includeTemp)
        } catch {
          throw new Error('当前行业的抖音授权状态无法安全读取。')
        }
      }
      const persist = async (): Promise<void> => {
        const value = await capture(false)
        try {
          if (value !== plain) await replaceCiphertext(archive, this.encryption.encrypt(value))
        } catch {
          throw new Error('当前行业的抖音授权状态无法安全保存。')
        }
      }
      if (!login) {
        try {
          return await run(root)
        } finally {
          await persist()
        }
      }
      const result = await run(root)
      const pendingResult = login.pending(result)
      if (pendingResult) this.rememberPending(brandId, await capture(true), pendingResult.expires)
      else {
        await persist()
        this.clearPending(brandId)
      }
      return result
    } finally {
      await this.removeProfileWorkspace(root, brandId)
    }
  }
}

export async function scopedQrPath(root: string, value: string): Promise<string> {
  if (!isAbsolute(value)) return ''
  const path = await realpath(value).catch(() => '')
  if (!path) return ''
  const rel = relative(root, path)
  return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel) ? path : ''
}
