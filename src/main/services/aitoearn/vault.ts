import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiAccount, CloudPlatform } from '../../../shared/aitoearn'

interface ConnectionSettings {
  key: string
  accounts: Partial<Record<CloudPlatform, AiAccount>>
}

function file(): string {
  return join(app.getPath('userData'), 'aitoearn-connections.bin')
}
function all(): Record<string, ConnectionSettings> {
  if (!existsSync(file())) return {}
  return JSON.parse(safeStorage.decryptString(readFileSync(file())))
}
export function connectionSettings(brand: string): ConnectionSettings {
  return all()[brand] ?? { key: '', accounts: {} }
}
function save(brand: string, settings: ConnectionSettings): void {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
    throw new Error('请先启用系统密钥存储，再保存 AiToEarn 密钥。')
  const bytes = safeStorage.encryptString(JSON.stringify({ ...all(), [brand]: settings }))
  const temp = file() + '.tmp'
  writeFileSync(temp, bytes, { mode: 0o600 })
  renameSync(temp, file())
}
export function saveKey(brand: string, input: unknown): void {
  if (typeof input !== 'string' || input.length > 1024 || /[\r\n]/.test(input))
    throw new Error('API Key 格式无效。')
  const key = input.trim()
  if (connectionSettings(brand).key !== key) save(brand, { key, accounts: {} })
}
export function bindAccount(
  brand: string,
  key: string,
  platform: CloudPlatform,
  account: AiAccount | undefined
): void {
  const settings = connectionSettings(brand)
  if (settings.key !== key) throw new Error('密钥已更改，请重新选择账号。')
  save(brand, { ...settings, accounts: { ...settings.accounts, [platform]: account } })
}
