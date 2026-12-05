import { app, ipcMain, net, shell, type BrowserWindow } from 'electron'
import type { AppReleaseStatus } from '../../shared/releases'
import { getSetting, setSetting } from '../database/settings'
import { defaultReleaseRepository, localReleaseAnnouncement } from '../release-config'
import { readReleaseToken, writeReleaseToken } from '../services/release-token'
import { githubRepository, isNewerRelease, selectAppRelease } from '../services/releases'
import { isLocalRenderer, requireMainWindow } from './main-window'

const repositorySetting = 'github_release_repository'
const maxResponseBytes = 2 * 1024 * 1024

function requestError(response: Response): string {
  if (response.status === 401) return 'GitHub 访问令牌已失效，请更新或清除令牌。'
  if (response.status === 404) return '找不到该 GitHub 仓库，或当前令牌没有读取权限。'
  if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
    return 'GitHub 限制了访问频率，请稍后重试。'
  }
  if (response.status === 403) return 'GitHub 拒绝访问，请检查仓库权限。'
  return `GitHub 返回了错误（HTTP ${response.status}）。`
}

async function readReleaseList(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('GitHub 没有返回发布数据。')
  const decoder = new TextDecoder()
  let body = ''
  let bytes = 0
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength
      if (bytes > maxResponseBytes) {
        void reader.cancel().catch(() => undefined)
        throw new Error('GitHub 返回的发布数据过大。')
      }
      body += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
  return JSON.parse(body + decoder.decode())
}

export function registerReleasesIpc(mainWindow: () => BrowserWindow | null): void {
  const configuredRepository =
    process.env.EARTH_TOOLBOX_RELEASE_REPOSITORY ?? defaultReleaseRepository
  const defaultRepository = configuredRepository ? githubRepository(configuredRepository) : null
  const savedRepository = getSetting(repositorySetting)
  const initialRepository =
    (savedRepository && githubRepository(savedRepository)) || defaultRepository
  const currentVersion = app.getVersion()
  let status: AppReleaseStatus = {
    currentVersion,
    repository: initialRepository,
    hasToken: initialRepository ? Boolean(readReleaseToken(initialRepository)) : false,
    state: 'idle',
    checkedAt: null,
    message: null,
    announcement: {
      title: `地球带货工具箱 v${currentVersion}`,
      body: localReleaseAnnouncement
    },
    release: null
  }
  let request: { controller: AbortController; result: Promise<AppReleaseStatus> } | null = null

  function update(changes: Partial<AppReleaseStatus>): AppReleaseStatus {
    status = { ...status, ...changes }
    const window = mainWindow()
    if (
      window &&
      !window.isDestroyed() &&
      !window.webContents.isDestroyed() &&
      isLocalRenderer(window.webContents.mainFrame.url)
    ) {
      window.webContents.send('releases:status', status)
    }
    return status
  }

  function check(): Promise<AppReleaseStatus> {
    if (request) return request.result
    const { repository } = status
    if (!repository) {
      return Promise.resolve(
        update({
          state: 'unconfigured',
          message: '请填写官方 GitHub 发布仓库。',
          checkedAt: null,
          release: null
        })
      )
    }
    const token = readReleaseToken(repository)
    update({ hasToken: Boolean(token), state: 'checking', message: null })
    const controller = new AbortController()
    const result = Promise.resolve().then(() => runCheck(repository, token, controller))
    request = { controller, result }
    return result
  }

  async function runCheck(
    repository: string,
    token: string | null,
    controller: AbortController
  ): Promise<AppReleaseStatus> {
    if (controller.signal.aborted) return status
    let changes: Partial<AppReleaseStatus>
    const timeout = AbortSignal.timeout(12_000)
    try {
      const response = await net.fetch(
        `https://api.github.com/repos/${repository}/releases?per_page=30`,
        {
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          bypassCustomProtocolHandlers: true,
          headers: token
            ? { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }
            : { Accept: 'application/vnd.github+json' },
          signal: AbortSignal.any([controller.signal, timeout])
        }
      )
      if (response.ok) {
        const release = selectAppRelease(
          await readReleaseList(response),
          repository,
          process.platform,
          process.arch
        )
        changes = {
          release,
          state:
            release && isNewerRelease(release.version, currentVersion)
              ? 'update-available'
              : 'current',
          message: release ? null : '该仓库暂无正式版本。'
        }
      } else {
        void response.body?.cancel().catch(() => undefined)
        changes = { release: null, state: 'error', message: requestError(response) }
      }
    } catch {
      changes = {
        state: 'error',
        release: null,
        message: timeout.aborted
          ? '连接 GitHub 超时，请稍后重试。'
          : '暂时无法读取 GitHub 发布数据。'
      }
    }
    if (controller.signal.aborted) return status
    request = null
    return update({ ...changes, checkedAt: new Date().toISOString() })
  }

  const handle = (action: string, operation: (input: unknown) => unknown): void => {
    ipcMain.handle(`releases:${action}`, (event, input: unknown) => {
      requireMainWindow(event, mainWindow())
      return operation(input)
    })
  }

  handle('getStatus', () => status)
  handle('check', () => check())
  handle('setRepository', (input) => {
    if (typeof input !== 'string' || input.length > 256) throw new Error('GitHub 仓库格式无效。')
    const normalized = githubRepository(input)
    if (input.trim() && !normalized) {
      throw new Error('请输入 owner/repo 或 https://github.com/owner/repo。')
    }
    setSetting(repositorySetting, normalized ?? '')
    const repository = normalized ?? defaultRepository
    if (repository?.toLowerCase() !== status.repository?.toLowerCase()) {
      request?.controller.abort()
      request = null
      update({
        repository,
        hasToken: false,
        state: 'idle',
        checkedAt: null,
        message: null,
        release: null
      })
    }
    return check()
  })
  handle('setToken', (input) => {
    const { repository } = status
    if (!repository) throw new Error('请先保存 GitHub 发布仓库。')
    if (typeof input !== 'string' || input.length > 256)
      throw new Error('GitHub 访问令牌格式无效。')
    writeReleaseToken(repository, input.trim())
    request?.controller.abort()
    request = null
    return check()
  })
  handle('openLink', async (kind) => {
    const url =
      kind === 'release'
        ? status.release?.url
        : kind === 'installer' && status.state === 'update-available' && status.release?.installer
          ? status.hasToken
            ? status.release.url
            : status.release.installer.url
          : null
    if (!url) throw new Error('当前没有可以打开的 GitHub 发布链接。')
    await shell.openExternal(url)
  })

  void check()
}
