import { beforeEach, describe, expect, it, vi } from 'vitest'
import { allowCreatorLoginStorage, creatorPage } from './pages'
import { openCreatorPage, openCreatorPublishWindow } from './windows'

const { windows, page } = vi.hoisted(() => ({
  windows: [] as Array<{
    partition: string
    backgroundThrottling: boolean
    show: ReturnType<typeof vi.fn>
    reloadIgnoringCache: ReturnType<typeof vi.fn>
    loadURL: ReturnType<typeof vi.fn>
    setMenu: ReturnType<typeof vi.fn>
  }>,
  page: { expired: false, login: false, redirect: '', blocked: vi.fn() }
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Menu: { buildFromTemplate: (items: unknown[]) => items },
    BrowserWindow: class extends EventEmitter {
      private url = ''
      private destroyed = false
      readonly show = vi.fn()
      readonly webContents = Object.assign(new EventEmitter(), {
        getURL: () => this.url,
        isDestroyed: () => false,
        isLoadingMainFrame: () => false,
        reloadIgnoringCache: vi.fn(),
        loadURL: vi.fn((url: string) => this.loadURL(url)),
        executeJavaScript: vi.fn(async (source: string) => source.includes('系统繁忙') ? page.expired : page.login),
        setWindowOpenHandler: vi.fn(),
        setAudioMuted: vi.fn()
      })
      constructor(options: { webPreferences: { partition: string; backgroundThrottling: boolean } }) {
        super()
        windows.push({
          partition: options.webPreferences.partition,
          backgroundThrottling: options.webPreferences.backgroundThrottling,
          show: this.show,
          reloadIgnoringCache: this.webContents.reloadIgnoringCache,
          loadURL: this.webContents.loadURL,
          setMenu: this.setMenu
        })
      }
      readonly removeMenu = vi.fn()
      readonly setMenu = vi.fn()
      readonly setMenuBarVisibility = vi.fn()
      readonly setAutoHideMenuBar = vi.fn()
      readonly setTitle = vi.fn()
      readonly focus = vi.fn()
      readonly showInactive = vi.fn()
      readonly setOpacity = vi.fn()
      isDestroyed(): boolean {
        return this.destroyed
      }
      destroy(): void {
        this.destroyed = true
        this.emit('closed')
      }
      isMinimized(): boolean {
        return false
      }
      isVisible(): boolean {
        return this.show.mock.calls.length > 0
      }
      async loadURL(url: string): Promise<void> {
        if (page.redirect) {
          this.webContents.emit('will-redirect', { url: page.redirect, isMainFrame: true, preventDefault: page.blocked })
          if (page.blocked.mock.calls.length) return
        }
        this.url = url
        this.webContents.emit('did-navigate', {}, url, 200)
      }
    },
    session: {
      fromPartition: () => ({
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        cookies: { flushStore: async () => undefined }
      })
    }
  }
})

beforeEach(() => {
  windows.length = 0
  page.expired = false
  page.login = false
  page.redirect = ''
  page.blocked.mockClear()
})

describe('creator publish window routing', () => {
  it('reuses a queued job window without reusing another job or the general publish window', async () => {
    const brand = { id: 'owner', name: '机主', style: '', labels: {} }
    await openCreatorPage(brand, 'kuaishou', 'publish', 'video')
    await Promise.all([
      openCreatorPage(brand, 'kuaishou', 'publish', 'video', 'job-a'),
      openCreatorPage(brand, 'kuaishou', 'publish', 'video', 'job-a')
    ])
    await openCreatorPage(brand, 'kuaishou', 'publish', 'video', 'job-b')
    expect(windows).toHaveLength(3)
    expect(windows[0].show).toHaveBeenCalledTimes(1)
    expect(windows[1].show).toHaveBeenCalledTimes(2)
    expect(windows[2].show).toHaveBeenCalledTimes(1)
    expect(new Set(windows.map((window) => window.partition)).size).toBe(1)
  })

  it('refreshes stale Douyin codes when the user reopens the same login window', async () => {
    const brand = { id: 'owner', name: '机主', style: '', labels: {} }
    page.login = true
    await openCreatorPage(brand, 'douyin', 'account')
    await openCreatorPage(brand, 'douyin', 'account')
    expect(windows[0].reloadIgnoringCache).not.toHaveBeenCalled()
    page.expired = true
    await openCreatorPage(brand, 'douyin', 'account')
    expect(windows).toHaveLength(1)
    expect(windows[0].backgroundThrottling).toBe(false)
    expect(windows[0].reloadIgnoringCache).toHaveBeenCalledTimes(1)
  })

  it('keeps a Channels login in one window and opens the workbench in the same session', async () => {
    const brand = { id: 'owner', name: '机主', style: '', labels: {} }
    page.login = true
    await openCreatorPage(brand, 'weixin', 'account')
    const window = windows[0]
    expect(window.backgroundThrottling).toBe(false)
    // A stale QR page can remain on screen after the platform has already signed the session in.
    const upload = await openCreatorPublishWindow(brand, 'weixin', new AbortController().signal)
    expect(upload.webContents.getURL()).toBe(creatorPage('weixin', 'publish'))
    expect(windows[1].partition).toBe(window.partition)
    expect(window.reloadIgnoringCache).not.toHaveBeenCalled()
    upload.destroy()
    if (process.platform === 'darwin') return
    const items = window.setMenu.mock.calls[0][0] as Array<{ label: string; click: () => void }>
    expect(items.map(({ label }) => label)).toEqual(['刷新当前页', '打开工作台'])
    items[1].click()
    expect(window.loadURL).toHaveBeenCalledWith('https://channels.weixin.qq.com/platform')
    expect(windows).toHaveLength(2)
  })

  it.each([
    ['douyin', 'https://creator.douyin.com/'],
    ['weixin', 'https://channels.weixin.qq.com/login.html']
  ] as const)('stops a signed-out %s upload probe before it requests another QR', async (platform, login) => {
    page.redirect = login
    const brand = { id: 'owner', name: '机主', style: '', labels: {} }
    await expect(openCreatorPublishWindow(brand, platform, new AbortController().signal))
      .rejects.toThrow('在工具箱内完成登录')
    expect(page.blocked).toHaveBeenCalledOnce()
  })

  it.each([
    ['weixin', 'https://open.weixin.qq.com'],
    ['douyin', 'https://sso.douyin.com']
  ] as const)('allows only the official %s sign-in frame to request storage', (platform, issuer) => {
    const top = creatorPage(platform, 'account')
    expect(allowCreatorLoginStorage(platform, 'storage-access', top, issuer, top)).toBe(true)
    expect(allowCreatorLoginStorage(platform, 'storage-access', top, issuer, 'https://other.test')).toBe(false)
    expect(allowCreatorLoginStorage(platform, 'storage-access', top, issuer + '.other.test')).toBe(false)
    expect(allowCreatorLoginStorage(platform, 'storage-access', 'https://other.test', issuer)).toBe(false)
    expect(allowCreatorLoginStorage(platform, 'clipboard-read', top, issuer)).toBe(false)
  })
})
