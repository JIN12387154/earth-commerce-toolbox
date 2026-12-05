import { BrowserWindow, session, type WebPreferences } from 'electron'
import type { CreatorBrand, CreatorPageInput, PlatformId } from '../../../shared/creator-accounts'
import { getCreatorAccounts } from './index'
import {
  allowedCreatorNavigation,
  creatorPage,
  creatorPartition,
  creatorPlatformName
} from './pages'

const windows = new Map<string, { window: BrowserWindow; ready: Promise<void> }>()
const hardenedPartitions = new Set<string>()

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

function protectWindow(
  window: BrowserWindow,
  platform: PlatformId,
  webPreferences: WebPreferences,
  isActive: () => boolean
): void {
  const blockNavigation = (event: Electron.Event, url: string): void => {
    if (!allowedCreatorNavigation(platform, url)) event.preventDefault()
  }
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.on('will-navigate', blockNavigation)
  window.webContents.on('will-redirect', (event, url, _sameDocument, isMainFrame) => {
    if (isMainFrame) blockNavigation(event, url)
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  const canOpenPopup = (): boolean => !window.isDestroyed() && window.isVisible() && isActive()
  window.webContents.setWindowOpenHandler(({ url }) => {
    // Keep official links and OAuth popups in the creator session.
    if (!canOpenPopup() || !allowedCreatorNavigation(platform, url)) return { action: 'deny' }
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
  url: string
): Promise<void> {
  const contents = window.webContents
  return new Promise((resolve, reject) => {
    let settled = false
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
    window.once('closed', closed)
    void window.loadURL(url).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_ABORTED') failed()
    })
  })
}

export async function openCreatorPage(
  brand: CreatorBrand,
  platform: PlatformId,
  mode: CreatorPageInput['mode'],
  kind?: CreatorPageInput['kind'],
  jobId?: string
): Promise<void> {
  const key = `${brand.id}/${platform}/${mode}/${mode === 'publish' ? (kind ?? 'video') : ''}/${jobId ?? ''}`
  const existing = windows.get(key)
  if (existing && !existing.window.isDestroyed()) {
    await existing.ready
    const { window } = existing
    if (window.isDestroyed()) throw new Error('官方创作窗口已关闭。')
    window.setTitle(titleFor(brand, platform))
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    return
  }

  const partition = creatorPartition(brand.id, platform)
  const creatorSession = session.fromPartition(partition)
  if (!hardenedPartitions.has(partition)) {
    creatorSession.setPermissionCheckHandler(() => false)
    creatorSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false))
    hardenedPartitions.add(partition)
  }
  const webPreferences: WebPreferences = {
    partition,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false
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
  const ready = loadCreatorWindow(window, platform, creatorPage(platform, mode, kind))
  windows.set(key, { window, ready })
  window.once('closed', () => {
    if (windows.get(key)?.window === window) windows.delete(key)
    void creatorSession.cookies.flushStore().catch(() => undefined)
  })
  try {
    await ready
    if (window.isDestroyed()) throw new Error('官方创作窗口已关闭。')
    window.show()
    window.focus()
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
}
