import { ipcMain, type BrowserWindow } from 'electron'
import {
  aiSetup,
  cloudAccount,
  cloudFor,
  openAi,
  openAiAccount,
  selectAccount
} from '../services/aitoearn'
import { saveKey } from '../services/aitoearn/vault'
import { isCloudPlatform } from '../../shared/aitoearn'
import { isCreatorPlatform, type CreatorAccountsAPI } from '../../shared/creator-accounts'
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
  handle('aiSetup', (id) => aiSetup(activeId(id)))
  handle('aiOpen', (input) => {
    const { brandId, destination } = accountInput(input)
    return openAi(activeId(brandId), String(destination))
  })
  handle('aiKey', (input) => {
    const { brandId, key } = accountInput(input),
      id = activeId(brandId)
    saveKey(id, key)
    return aiSetup(id)
  })
  handle('aiAccounts', (id) => cloudFor(activeId(id)).cloud.accounts(AbortSignal.timeout(30_000)))
  handle('aiSelect', async (input) => {
    const { brandId, platform, accountId } = accountInput(input),
      id = activeId(brandId)
    if (!isCreatorPlatform(platform) || !isCloudPlatform(platform) || typeof accountId !== 'string')
      throw new Error('账号选择无效。')
    await selectAccount(id, platform, accountId)
    return aiSetup(activeId(id))
  })
  handle('aiCategories', (id) => {
    const { cloud, account } = cloudAccount(activeId(id), 'bilibili')
    return cloud.categories(account.id, AbortSignal.timeout(30_000))
  })
  handle('aiLogin', (input) => {
    const { brandId, platform } = accountInput(input)
    if (!isCreatorPlatform(platform)) throw new Error('发布平台无效。')
    return openAiAccount(activeId(brandId), platform)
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
    const state = getCreatorAccounts().switchTo(id)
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
    return getCreatorAccounts().withActive(brandId, async (brand) => {
      await openCreatorPage(brand, platform, mode, kind, undefined, mainWindow())
    })
  })
}
