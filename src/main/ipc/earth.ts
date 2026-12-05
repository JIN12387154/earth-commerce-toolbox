import { app, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'

function owner(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url || ''
  if (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)) return
  try {
    if (
      resolve(fileURLToPath(url.split('#')[0])) ===
      resolve(join(__dirname, '../renderer/index.html'))
    )
      return
  } catch {
    /* Reject external windows. */
  }
  throw new Error('该操作仅能在本机工具箱窗口执行')
}

export function registerEarthIpc(): void {
  ipcMain.handle('earth:info', (event) => {
    owner(event)
    return { name: app.getName(), version: app.getVersion() }
  })
  ipcMain.handle('earth:license', async (event) => {
    owner(event)
    const license = app.isPackaged
      ? join(process.resourcesPath, 'LICENSE.txt')
      : join(app.getAppPath(), 'LICENSE')
    if (!existsSync(license) || !readFileSync(license, 'utf8').trim())
      throw new Error('本地许可文件尚未就绪')
    await shell.openPath(license)
  })
}
