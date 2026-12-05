import { describe, expect, it, vi } from 'vitest'
import { openCreatorPage } from './windows'

const { windows } = vi.hoisted(() => ({
  windows: [] as Array<{ partition: string; show: ReturnType<typeof vi.fn> }>
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    BrowserWindow: class extends EventEmitter {
      private url = ''
      readonly show = vi.fn()
      readonly webContents = Object.assign(new EventEmitter(), {
        getURL: () => this.url,
        isDestroyed: () => false,
        setWindowOpenHandler: vi.fn()
      })
      constructor(options: { webPreferences: { partition: string } }) {
        super()
        windows.push({ partition: options.webPreferences.partition, show: this.show })
      }
      readonly removeMenu = vi.fn()
      readonly setTitle = vi.fn()
      readonly focus = vi.fn()
      isDestroyed(): boolean {
        return false
      }
      isMinimized(): boolean {
        return false
      }
      async loadURL(url: string): Promise<void> {
        this.url = url
        this.webContents.emit('did-navigate', {}, url, 200)
      }
    },
    session: {
      fromPartition: () => ({
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn()
      })
    }
  }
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
})
