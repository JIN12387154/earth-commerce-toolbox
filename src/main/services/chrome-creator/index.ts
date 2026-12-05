import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ChromeBridge, type Binding } from './bridge'

let bridge: ChromeBridge | undefined
export function getChromeBridge(): ChromeBridge {
  if (bridge) return bridge
  const file = join(app.getPath('userData'), 'creator-chrome-pairings.bin')
  const bindings: Binding[] = existsSync(file)
    ? JSON.parse(safeStorage.decryptString(readFileSync(file)))
    : []
  bridge = new ChromeBridge(bindings, (entries) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统暂时无法安全保存 Chrome 配对。')
    const temp = file + '.tmp'
    writeFileSync(temp, safeStorage.encryptString(JSON.stringify(entries)), { mode: 0o600 })
    renameSync(temp, file)
  })
  if (bindings.length) void bridge.listen().catch(() => undefined)
  app.once('will-quit', () => bridge?.close())
  return bridge
}

export function chromeExtensionFolder(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'chrome-creator')
    : join(app.getAppPath(), 'resources', 'chrome-creator')
}
