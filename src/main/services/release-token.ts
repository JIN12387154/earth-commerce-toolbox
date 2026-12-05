import { app, safeStorage } from 'electron'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const fineGrainedToken = /^github_pat_[\dA-Za-z_]{20,245}$/

function canEncrypt(): boolean {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  )
}

function tokenFile(repository: string): { directory: string; path: string } {
  const directory = join(app.getPath('userData'), 'release-credentials')
  const name = createHash('sha256').update(repository.toLowerCase()).digest('hex')
  return { directory, path: join(directory, name) }
}

export function readReleaseToken(repository: string): string | null {
  try {
    const ciphertext = readFileSync(tokenFile(repository).path)
    if (!canEncrypt()) return null
    const token = safeStorage.decryptString(ciphertext)
    return fineGrainedToken.test(token) ? token : null
  } catch {
    return null
  }
}

export function writeReleaseToken(repository: string, token: string): void {
  const { directory, path } = tokenFile(repository)
  if (!token) {
    rmSync(path, { force: true })
    return
  }
  if (!fineGrainedToken.test(token)) {
    throw new Error('请输入以 github_pat_ 开头的 GitHub 细粒度访问令牌。')
  }
  if (!canEncrypt()) throw new Error('本机系统加密不可用，无法保存 GitHub 访问令牌。')
  const ciphertext = safeStorage.encryptString(token)
  const temporary = `${path}.tmp`
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(temporary, ciphertext, { mode: 0o600 })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}
