import { registerEarthIpc } from './earth'
import { registerSettingsIpc } from './settings'
import { registerUserIpc } from './users'
import { registerTaskIpc } from './tasks'
import { registerPostIpc } from './posts'
import { registerVideoIpc } from './video'
import { registerAnalysisIpc } from './analysis'
import { registerScriptsIpc } from './scripts'
import { registerSystemIpc } from './system'
import { registerStorageIpc } from './storage'
import { registerPanelIpc } from './panel'
import { registerDouyinStudioIpc } from './douyin-studio'
import { registerCreatorAccountsIpc } from './creator-accounts'
import { registerDistributionIpc } from './distribution'
import { registerReleasesIpc } from './releases'
import type { BrowserWindow } from 'electron'

/** 注册全部 IPC handler。按领域拆分在同目录各文件里，须在 app ready 之后调用 */
export function registerIpcHandlers(mainWindow: () => BrowserWindow | null): void {
  registerEarthIpc()
  registerDouyinStudioIpc(mainWindow)
  registerCreatorAccountsIpc(mainWindow)
  registerDistributionIpc(mainWindow)
  registerSettingsIpc()
  registerUserIpc()
  registerTaskIpc()
  registerPostIpc()
  registerVideoIpc()
  registerAnalysisIpc()
  registerScriptsIpc()
  registerSystemIpc()
  registerStorageIpc()
  registerPanelIpc()
  registerReleasesIpc(mainWindow)
}
