import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AppReleaseStatus } from '../../shared/releases'
import { githubRepository, isNewerRelease, selectAppRelease } from '../services/releases'
import { registerReleasesIpc } from './releases'

const mock = vi.hoisted(() => ({
  handle: vi.fn(),
  fetch: vi.fn(),
  openExternal: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  readToken: vi.fn(),
  writeToken: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.6.0' },
  ipcMain: { handle: mock.handle },
  net: { fetch: mock.fetch },
  shell: { openExternal: mock.openExternal }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../database/settings', () => ({
  getSetting: mock.getSetting,
  setSetting: mock.setSetting
}))
vi.mock('../services/release-token', () => ({
  readReleaseToken: mock.readToken,
  writeReleaseToken: mock.writeToken
}))

const repository = 'Earth/Toolbox'
const tag = 'earth-commerce-toolbox-v1.10.0'
const installerName = 'EarthCommerceToolbox-Setup-1.10.0-x64.exe'
const releaseUrl = `https://github.com/${repository}/releases/tag/${tag}`
const installerUrl = `https://github.com/${repository}/releases/download/${tag}/${installerName}`
const mainFrame = {
  url: pathToFileURL(resolve(__dirname, '../renderer/index.html')).href + '#/home',
  frameTreeNodeId: 11,
  processId: 7
}
const webContents = { mainFrame, isDestroyed: () => false, send: vi.fn() }
const mainWindow = { webContents, isDestroyed: () => false } as unknown as BrowserWindow
const mainEvent = { sender: webContents, senderFrame: mainFrame }

function asset(name: string, url: string): Record<string, unknown> {
  return { name, state: 'uploaded', size: 100, browser_download_url: url }
}

function stableRelease(tagName: string, fields = {}): Record<string, unknown> {
  return { draft: false, prerelease: false, tag_name: tagName, ...fields }
}

function call<T = AppReleaseStatus>(channel: string, arg?: unknown, event = mainEvent): T {
  const call = mock.handle.mock.calls.find(([name]) => name === `releases:${channel}`)
  if (!call) throw new Error(`IPC handler missing: ${channel}`)
  return call[1](event, arg) as T
}

describe('GitHub release selection', () => {
  it('accepts only GitHub owner/repo paths', () => {
    expect(githubRepository(' https://github.com/Earth/Toolbox.git/ ')).toBe(repository)
    for (const value of [
      'https://evil.test/Earth/Toolbox',
      'http://github.com/Earth/Toolbox',
      'https://github.com@evil.test/Earth/Toolbox',
      'Earth/..',
      'Earth/Toolbox?token=secret',
      'Earth/Toolbox/releases',
      'Earth/%2e%2e'
    ])
      expect(githubRepository(value)).toBeNull()
  })

  it('compares stable versions numerically and recognizes upgrades from prerelease builds', () => {
    expect(isNewerRelease('1.10.0', '1.9.0')).toBe(true)
    expect(isNewerRelease('1.10.0', '1.10.0-beta.1')).toBe(true)
    expect(isNewerRelease('1.10.0', '1.10.0+build')).toBe(false)
    expect(isNewerRelease('1.9.0', '1.10.0')).toBe(false)
  })

  it('uses published stable versions, bounded text and official matching setup assets', () => {
    const payload = [
      stableRelease('v1.9.0'),
      stableRelease('v90.0.0', { draft: true }),
      stableRelease('v91.0.0', { prerelease: true }),
      stableRelease('v92.0.0-beta.9'),
      stableRelease('unrelated-v93.0.0'),
      stableRelease(tag, {
        name: '更新\u0000内容',
        body: 'a'.repeat(12000),
        html_url: 'https://evil.test/',
        assets: [
          asset('OtherApp-setup-1.10.0.exe', 'https://github.com/other/project/'),
          asset(installerName, installerUrl.replace('github.com', 'github.com.evil.test')),
          asset(installerName, installerUrl.replace(repository, 'other/project')),
          asset(installerName, installerUrl.replace(tag, 'v1.9.0')),
          asset(installerName, installerUrl)
        ]
      })
    ]
    const release = selectAppRelease(payload, repository, 'win32', 'x64')
    expect(release).toMatchObject({
      version: '1.10.0',
      title: '更新内容',
      url: releaseUrl,
      installer: { name: installerName, url: installerUrl }
    })
    expect(release?.body).toHaveLength(6000)
    expect(selectAppRelease(payload, repository, 'darwin', 'arm64')?.installer).toBeNull()
    expect(selectAppRelease(payload, repository, 'win32', 'arm64')?.installer).toBeNull()
  })
})

describe('release IPC', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('EARTH_TOOLBOX_RELEASE_REPOSITORY', '')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('shows the local announcement without a configured remote', () => {
    registerReleasesIpc(() => mainWindow)
    expect(call('getStatus')).toMatchObject({
      state: 'unconfigured',
      currentVersion: '1.6.0',
      release: null,
      announcement: { title: expect.stringContaining('1.6.0') }
    })
    expect(mock.fetch).not.toHaveBeenCalled()
  })

  it('checks once on startup, shares pending work and only opens known links', async () => {
    mock.getSetting.mockReturnValue(repository)
    mock.fetch.mockResolvedValue(new Response(JSON.stringify([stableRelease(tag)])))
    registerReleasesIpc(() => mainWindow)
    expect(call('getStatus').state).toBe('checking')
    await expect(call<Promise<AppReleaseStatus>>('check')).resolves.toMatchObject({
      state: 'update-available',
      repository,
      release: { url: releaseUrl }
    })
    expect(mock.fetch).toHaveBeenCalledTimes(1)
    expect(mock.fetch).toHaveBeenCalledWith(
      `https://api.github.com/repos/${repository}/releases?per_page=30`,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' })
    )
    await expect(call<Promise<void>>('openLink', 'file:///bad')).rejects.toThrow()
    await call<Promise<void>>('openLink', 'release')
    expect(mock.openExternal.mock.calls).toEqual([[releaseUrl]])
  })

  it('reports network errors and does not carry old results across repository changes', async () => {
    mock.getSetting.mockReturnValue(repository)
    let completeOldRequest: (response: Response) => void = () => {}
    mock.fetch
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completeOldRequest = resolve
        })
      )
      .mockRejectedValueOnce(new Error('network error'))
    registerReleasesIpc(() => mainWindow)
    const previous = call<Promise<AppReleaseStatus>>('check')
    await Promise.resolve()
    const status = await call<Promise<AppReleaseStatus>>('setRepository', 'Earth/New')
    expect(status).toMatchObject({
      repository: 'Earth/New',
      state: 'error',
      release: null,
      announcement: expect.any(Object)
    })
    completeOldRequest(new Response(JSON.stringify([stableRelease(tag)])))
    await previous
    expect(call('getStatus')).toEqual(status)
    expect(mock.setSetting).toHaveBeenCalledWith('github_release_repository', 'Earth/New')
  })

  it('uses a saved token solely on the GitHub API and clears it on demand', async () => {
    const fakeToken = 'github_pat_example_example_example'
    mock.getSetting.mockReturnValue(repository)
    mock.fetch
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([stableRelease(tag)])))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    mock.writeToken.mockImplementation((_repo: string, input: string) => {
      mock.readToken.mockReturnValue(input || null)
    })
    registerReleasesIpc(() => mainWindow)
    await call<Promise<AppReleaseStatus>>('check')
    const authenticated = await call<Promise<AppReleaseStatus>>('setToken', fakeToken)
    expect(authenticated).toMatchObject({ hasToken: true, state: 'update-available' })
    expect(JSON.stringify(authenticated)).not.toContain(fakeToken)
    expect(mock.fetch).toHaveBeenNthCalledWith(
      2,
      `https://api.github.com/repos/${repository}/releases?per_page=30`,
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ Authorization: `Bearer ${fakeToken}` })
      })
    )
    await expect(call<Promise<AppReleaseStatus>>('setToken', '')).resolves.toMatchObject({
      hasToken: false,
      state: 'error'
    })
    expect(mock.fetch.mock.calls[2][1].headers).not.toHaveProperty('Authorization')
  })

  it('rejects every action from external pages, login windows, and subframes', () => {
    registerReleasesIpc(() => mainWindow)
    expect(call('getStatus').state).toBe('unconfigured')
    const foreignEvents = [
      { sender: webContents, senderFrame: { ...mainFrame, url: 'https://github.com/' } },
      { sender: { ...webContents }, senderFrame: mainFrame },
      { sender: webContents, senderFrame: { ...mainFrame, frameTreeNodeId: 12 } }
    ]
    const actions = [
      ['getStatus', undefined],
      ['check', undefined],
      ['setRepository', repository],
      ['setToken', 'github_pat_example_example_example'],
      ['openLink', 'release']
    ] as const
    for (const event of foreignEvents) {
      for (const [action, input] of actions) {
        expect(() => call(action, input, event)).toThrow('只接受本机工具箱主窗口')
      }
    }
    expect(mock.setSetting).not.toHaveBeenCalled()
    expect(mock.writeToken).not.toHaveBeenCalled()
    expect(mock.fetch).not.toHaveBeenCalled()
    expect(mock.openExternal).not.toHaveBeenCalled()
  })
})
