import { BrowserWindow, Menu, session, type WebContents, type WebPreferences } from 'electron'
import type { CreatorBrand, CreatorPageInput, PlatformId } from '../../../shared/creator-accounts'
import { getCreatorAccounts } from './index'
import {
  allowedCreatorNavigation,
  allowCreatorLoginStorage,
  creatorPage,
  creatorPartition,
  creatorPlatformName,
  isCreatorLoginAddress
} from './pages'

const windows = new Map<string, { window: BrowserWindow; ready: Promise<void> }>()
const hardenedPartitions = new Set<string>()
const redirectedToLogin = new WeakSet<WebContents>()

export function creatorNeedsLogin(contents: WebContents): boolean {
  return redirectedToLogin.has(contents)
}

export function showCreatorBrand(brandId: string): void {
  for (const [key, { window }] of windows) {
    if (!key.startsWith(brandId + '/') && !window.isDestroyed()) window.hide()
  }
}

export function updateCreatorWindowTitles(brand: CreatorBrand): void {
  for (const [key, { window }] of windows) {
    if (!key.startsWith(brand.id + '/') || window.isDestroyed()) continue
    const platform = key.split('/')[1] as PlatformId
    window.setTitle(titleFor(brand, platform))
  }
}

function titleFor(brand: CreatorBrand, platform: PlatformId): string {
  const label = brand.labels[platform]
  return [brand.name, creatorPlatformName(platform), label].filter(Boolean).join(' · ')
}

function creatorWindowKey(
  brandId: string,
  platform: PlatformId,
  mode: CreatorPageInput['mode'],
  kind?: CreatorPageInput['kind'],
  jobId?: string
): string {
  return `${brandId}/${platform}/${mode}/${mode === 'publish' ? (kind ?? 'video') : ''}/${jobId ?? ''}`
}

async function currentLoginPage(window: BrowserWindow, platform: PlatformId): Promise<boolean> {
  if (window.isDestroyed() || !window.isVisible()) return false
  const contents = window.webContents
  if (contents.isLoadingMainFrame()) return true
  const url = contents.getURL()
  if (!allowedCreatorNavigation(platform, url)) return false
  const address = new URL(url)
  if (/\/(login(?:\.html)?|signin|passport)(\/|$)/i.test(address.pathname) ||
    address.hostname === 'open.weixin.qq.com' ||
    address.hostname === 'sso.douyin.com' || address.hostname === 'passport.douyin.com') return true
  return contents.executeJavaScript(
    `(() => /扫码登录|我是创作者|登录视频号助手|二维码.{0,8}(?:失效|过期)/.test((document.body?.innerText ?? '').slice(0, 4000)))()`
  ).then((login: unknown) => login === true).catch(() => false)
}

function enableLoginCommands(window: BrowserWindow, platform: PlatformId, owner?: BrowserWindow | null): void {
  if (process.platform === 'darwin' || (platform !== 'douyin' && platform !== 'weixin')) return
  const contents = window.webContents
  const workbench = creatorPage(platform, 'account')
  window.setMenu(Menu.buildFromTemplate([
    {
      label: '刷新当前页',
      accelerator: 'F5',
      click: () => { if (!contents.isDestroyed()) contents.reloadIgnoringCache() }
    },
    {
      label: '打开工作台',
      click: () => {
        if (contents.isDestroyed()) return
        // Let the official page resume the current session using its normal login redirects.
        void contents.loadURL(workbench).catch(() => undefined)
      }
    },
    ...(owner ? [{
      label: '返回投稿并检查',
      click: () => {
        if (owner.isDestroyed()) return
        window.hide()
        if (owner.isMinimized()) owner.restore()
        owner.show()
        owner.focus()
      }
    }] : [])
  ]))
  window.setAutoHideMenuBar(false)
  window.setMenuBarVisibility(true)
}

async function reloadExpiredDouyinLogin(window: BrowserWindow): Promise<void> {
  if (!(await currentLoginPage(window, 'douyin')) || window.isDestroyed()) return
  const contents = window.webContents
  const url = contents.getURL()
  if (!allowedCreatorNavigation('douyin', url)) return
  const expired = await contents.executeJavaScript(
    `(() => { const text = (document.body?.innerText ?? '').slice(0, 4000)
      return /二维码.{0,8}(?:失效|过期)/.test(text) && !/频繁|请求过多|系统繁忙/.test(text) })()`
  ).catch(() => false)
  if (expired === true && !contents.isDestroyed() && contents.getURL() === url) contents.reloadIgnoringCache()
}

function protectWindow(
  window: BrowserWindow,
  platform: PlatformId,
  webPreferences: WebPreferences,
  isActive: () => boolean
): void {
  const blockNavigation = (event: Electron.Event & { url: string }): void => {
    if (!allowedCreatorNavigation(platform, event.url)) event.preventDefault()
  }
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.on('will-navigate', blockNavigation)
  window.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame) blockNavigation(event)
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  const canOpenPopup = (): boolean => !window.isDestroyed() && window.isVisible() && isActive()
  window.webContents.setWindowOpenHandler(({ url }) => {
    // Keep official links and OAuth popups in the creator session.
    const blank = (url === '' || url === 'about:blank') &&
      (platform === 'douyin' || platform === 'weixin') &&
      allowedCreatorNavigation(platform, window.webContents.getURL())
    if (!canOpenPopup() || (!blank && !allowedCreatorNavigation(platform, url))) {
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: { title: window.getTitle(), show: false, webPreferences }
    }
  })
  window.webContents.on('did-create-window', (popup) => {
    if (!canOpenPopup()) {
      popup.destroy()
      return
    }
    popup.setTitle(window.getTitle())
    popup.setParentWindow(window)
    const hide = (): void => {
      if (!popup.isDestroyed()) popup.hide()
    }
    window.on('hide', hide)
    window.once('closed', () => {
      if (!popup.isDestroyed()) popup.destroy()
    })
    popup.once('closed', () => window.off('hide', hide))
    protectWindow(popup, platform, webPreferences, isActive)
    popup.show()
  })
}

function loadCreatorWindow(
  window: BrowserWindow,
  platform: PlatformId,
  url: string,
  checkUploadSession = false
): Promise<void> {
  const contents = window.webContents
  return new Promise((resolve, reject) => {
    let settled = false
    const stopLoginRedirect = (event: Electron.Event & { isMainFrame: boolean; url: string }): void => {
      if (!event.isMainFrame || !isCreatorLoginAddress(platform, event.url)) return
      event.preventDefault()
      redirectedToLogin.add(contents)
      finish('请点「登录创作台」在工具箱内完成登录，再点「检查平台登录」。')
    }
    const committed = (_event: Electron.Event, pageUrl: string, responseCode: number): void => {
      if (!allowedCreatorNavigation(platform, pageUrl)) return
      if ((responseCode >= 200 && responseCode < 300) || responseCode === 304) finish()
      else if (responseCode >= 400) finish(`官方创作页返回 HTTP ${responseCode}，请稍后重试。`)
    }
    const failed = (): void => finish('暂时无法打开官方创作页，请检查网络后重试。')
    const closed = (): void => finish('官方创作窗口已关闭。')
    const onFail = (
      _event: Electron.Event,
      code: number,
      _description: string,
      _url: string,
      mainFrame: boolean
    ): void => {
      if (mainFrame && code !== -3) failed()
    }
    const timeout = setTimeout(() => finish('打开官方创作页超时，请检查网络后重试。'), 45_000)
    function finish(message?: string): void {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      contents.off('did-navigate', committed)
      contents.off('did-fail-load', onFail)
      window.off('closed', closed)
      if (message) reject(new Error(creatorPlatformName(platform) + '：' + message))
      else resolve()
    }
    // A creator site may keep loading third-party assets long after its main document opens.
    contents.on('did-navigate', committed)
    contents.on('did-fail-load', onFail)
    if (checkUploadSession && (platform === 'douyin' || platform === 'weixin')) {
      contents.on('will-redirect', stopLoginRedirect)
      contents.on('will-navigate', stopLoginRedirect)
    }
    window.once('closed', closed)
    void window.loadURL(url).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_ABORTED') failed()
    })
  })
}

function createCreatorWindow(brand: CreatorBrand, platform: PlatformId, background = false): BrowserWindow {
  const partition = creatorPartition(brand.id, platform)
  const creatorSession = session.fromPartition(partition)
  if (!hardenedPartitions.has(partition)) {
    creatorSession.setPermissionCheckHandler((contents, permission, origin, details) =>
      !!contents && !contents.isDestroyed() &&
      allowCreatorLoginStorage(platform, permission, contents.getURL(), origin, details.embeddingOrigin)
    )
    creatorSession.setPermissionRequestHandler((contents, permission, decide, details) =>
      decide(!contents.isDestroyed() &&
        allowCreatorLoginStorage(platform, permission, contents.getURL(), details.requestingUrl))
    )
    hardenedPartitions.add(partition)
  }
  const webPreferences: WebPreferences = {
    partition,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
    // QR polling must keep running while the user is looking at their phone or another login window.
    backgroundThrottling: !background && platform !== 'douyin' && platform !== 'weixin'
  }
  const window = new BrowserWindow({
    title: titleFor(brand, platform),
    width: 1260,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    webPreferences
  })
  window.removeMenu()
  protectWindow(window, platform, webPreferences, () => {
    try {
      getCreatorAccounts().requireActive(brand.id)
      return true
    } catch {
      return false
    }
  })
  window.once('closed', () => {
    void creatorSession.cookies.flushStore().catch(() => undefined)
  })
  return window
}

export async function openCreatorPage(
  brand: CreatorBrand,
  platform: PlatformId,
  mode: CreatorPageInput['mode'],
  kind?: CreatorPageInput['kind'],
  jobId?: string,
  owner?: BrowserWindow | null
): Promise<void> {
  const key = creatorWindowKey(brand.id, platform, mode, kind, jobId)
  const existing = windows.get(key)
  if (existing && !existing.window.isDestroyed()) {
    await existing.ready
    const { window } = existing
    if (window.isDestroyed()) throw new Error('官方创作窗口已关闭。')
    window.setTitle(titleFor(brand, platform))
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    if (mode === 'account' && platform === 'douyin') await reloadExpiredDouyinLogin(window)
    return
  }

  const window = createCreatorWindow(brand, platform)
  if (mode === 'account') {
    enableLoginCommands(window, platform, owner)
    window.setTitle(titleFor(brand, platform) + ' · 正在打开')
    window.show()
    window.focus()
  }
  const ready = loadCreatorWindow(window, platform, creatorPage(platform, mode, kind))
  windows.set(key, { window, ready })
  window.once('closed', () => {
    if (windows.get(key)?.window === window) windows.delete(key)
  })
  try {
    await ready
    if (window.isDestroyed()) throw new Error('官方创作窗口已关闭。')
    if (mode === 'account') window.setTitle(titleFor(brand, platform))
    else {
      window.show()
      window.focus()
    }
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
}

export async function openCreatorPublishWindow(
  brand: CreatorBrand,
  platform: PlatformId,
  signal: AbortSignal,
  purpose: 'check' | 'publish' = 'publish'
): Promise<BrowserWindow> {
  signal.throwIfAborted()
  const window = createCreatorWindow(brand, platform, true)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.setAudioMuted(true)
  const interrupt = (): void => {
    if (!window.isDestroyed()) window.destroy()
  }
  signal.addEventListener('abort', interrupt, { once: true })
  window.once('closed', () => signal.removeEventListener('abort', interrupt))
  try {
    await loadCreatorWindow(window, platform, creatorPage(platform, 'publish', 'video'), true)
    signal.throwIfAborted()
    if (purpose === 'publish') window.showInactive()
    return window
  } catch (error) {
    interrupt()
    throw error
  }
}
