import { ipcMain, type BrowserWindow } from 'electron'
import { socialAccount, socialReview } from '../services/social-publisher'
import {
  creatorOperationsSignal,
  trackCreatorOperation
} from '../services/creator-accounts/cli-scope'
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
  handle('socialLogin', (input) => {
    const { brandId, platform } = accountInput(input)
    if (!isCreatorPlatform(platform)) throw new Error('无效的投稿平台。')
    const brand = getCreatorAccounts().requireActive(brandId)
    return trackCreatorOperation(() =>
      socialAccount(brand, platform, 'login', creatorOperationsSignal)
    )
  })
  handle('socialReview', (input) => {
    const { brandId, platform } = accountInput(input)
    if (!isCreatorPlatform(platform)) throw new Error('无效的投稿平台。')
    const brand = getCreatorAccounts().requireActive(brandId)
    return trackCreatorOperation(() => socialReview(brand.id, platform, creatorOperationsSignal))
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
