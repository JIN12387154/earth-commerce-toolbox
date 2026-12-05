import { is } from '@electron-toolkit/utils'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function isLocalRenderer(url: string): boolean {
  try {
    const origin = new URL(url)
    origin.hash = ''
    if (is.dev && process.env.ELECTRON_RENDERER_URL) {
      const development = new URL(process.env.ELECTRON_RENDERER_URL)
      development.hash = ''
      if (
        ['http:', 'https:'].includes(development.protocol) &&
        ['localhost', '127.0.0.1', '[::1]'].includes(development.hostname) &&
        origin.href === development.href
      )
        return true
    }
    return (
      origin.protocol === 'file:' &&
      !origin.search &&
      resolve(fileURLToPath(origin)) === resolve(join(__dirname, '../renderer/index.html'))
    )
  } catch {
    return false
  }
}

export function requireMainWindow(
  event: IpcMainInvokeEvent,
  window: BrowserWindow | null
): BrowserWindow {
  const frame = event.senderFrame
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    !frame ||
    frame.frameTreeNodeId !== event.sender.mainFrame.frameTreeNodeId ||
    frame.processId !== event.sender.mainFrame.processId ||
    !isLocalRenderer(frame.url)
  )
    throw new Error('此功能只接受本机工具箱主窗口的操作。')
  return window
}
