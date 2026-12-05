import { clipboard, ipcMain, shell, type BrowserWindow } from 'electron'
import { chromeExtensionFolder, getChromeBridge } from '../services/chrome-creator'
import { isCreatorPlatform, usesCreatorChrome, type CreatorAccountsAPI } from '../../shared/creator-accounts'
import { getCreatorAccounts } from '../services/creator-accounts'
import { accountInput } from '../services/creator-accounts/store'
import {
  openCreatorPage,
  showCreatorBrand,
  updateCreatorWindowTitles
} from '../services/creator-accounts/windows'
import { requireMainWindow } from './main-window'

export function registerCreatorAccountsIpc(mainWindow: () => BrowserWindow | null): void {
  const handle = (
    action: keyof CreatorAccountsAPI,
    operation: (input: unknown) => unknown
  ): void => {
    ipcMain.handle('creatorAccounts:' + action, (event, input: unknown) => {
      requireMainWindow(event, mainWindow())
      return operation(input)
    })
  }
  const activeId = (input: unknown): string => getCreatorAccounts().requireActive(input).id
  handle('chromeStatus', async input => {
    const bridge = getChromeBridge()
    const state = bridge.status(activeId(input))
    if (state.paired) await bridge.listen()
    return state
  })
  handle('chromePair', async input => {
    const code = await getChromeBridge().pair(activeId(input))
    clipboard.writeText(code)
  })

  handle('chromeUnpair', input => getChromeBridge().revoke(activeId(input)))
  handle('chromeFolder', async () => {
    const path = chromeExtensionFolder()
    if (await shell.openPath(path)) throw new Error('Chrome 扩展目录无法打开。')
    return path
  })
  handle('list', () => getCreatorAccounts().list())
  handle('create', (input) => getCreatorAccounts().create(input))
  handle('update', (input) => {
    const state = getCreatorAccounts().update(input)
    const id = accountInput(input).brandId
    const brand = state.brands.find((item) => item.id === id)
    if (brand) updateCreatorWindowTitles(brand)
    return state
  })
  handle('setLabel', (input) => {
    const state = getCreatorAccounts().setLabel(input)
    const id = accountInput(input).brandId
    const brand = state.brands.find((item) => item.id === id)
    if (brand) updateCreatorWindowTitles(brand)
    return state
  })
  handle('switchTo', (id) => {
    const previous = getCreatorAccounts().list().activeId
    const state = getCreatorAccounts().switchTo(id)
    if (state.activeId !== previous) getChromeBridge().cancelPair(previous)
    showCreatorBrand(state.activeId)
    return state
  })
  handle('open', (input) => {
    const { brandId, platform, mode, kind } = accountInput(input)
    if (
      !isCreatorPlatform(platform) ||
      (mode !== 'account' && mode !== 'publish') ||
      (kind !== undefined && kind !== 'video' && kind !== 'images')
    ) {
      throw new Error('创作平台或窗口类型无效。')
    }
    return getCreatorAccounts().withActive(brandId, async brand => {
      if (mode === 'account' && usesCreatorChrome(platform) && getChromeBridge().status(brand.id).paired) {
        await getChromeBridge().connection(brand.id).call('account', { platform }, AbortSignal.timeout(10_000))
        return
      }
      await openCreatorPage(brand, platform, mode, kind, undefined, mainWindow())
    })
  })
}
