import { app, dialog, ipcMain, net, shell, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { OWNER_CREATOR_ID } from '../../shared/creator-accounts'
import type { DouyinClip, DouyinStudioAPI } from '../../shared/douyin-studio'
import { getCreatorAccounts } from '../services/creator-accounts'
import {
  creatorDouyinCommand,
  initializeCreatorCli,
  trackCreatorOperation
} from '../services/creator-accounts/cli-scope'
import {
  assertCliVideoPublishAvailable,
  cliInstalled,
  cliVideoPublishCapability,
  record
} from '../services/douyin-studio/official-cli'
import { installOfficialCli } from '../services/douyin-studio/install-cli'
import { DouyinPublisher, videoExtensions } from '../services/douyin-studio/publish'
import { DouyinRead } from '../services/douyin-studio/read'
import { douyinStagingDirectory } from '../services/douyin-studio/staging'
import { ffmpegPath, ffprobePath } from '../utils/ffmpeg-path'
import { requireMainWindow } from './main-window'

const execute = promisify(execFile)

async function readMedia(path: string): Promise<Pick<DouyinClip, 'durationSeconds' | 'thumbnail'>> {
  const videoInput = ['-protocol_whitelist', 'file,pipe']
  const [metadata, preview] = await Promise.allSettled([
    execute(
      ffprobePath,
      [
        '-v',
        'error',
        ...videoInput,
        '-show_entries',
        'format=duration:stream=codec_type,duration',
        '-of',
        'json',
        path
      ],
      { windowsHide: true, timeout: 8_000, maxBuffer: 128 * 1024, encoding: 'utf8' }
    ),
    execute(
      ffmpegPath,
      [
        '-v',
        'error',
        '-nostdin',
        ...videoInput,
        '-i',
        path,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=320:320:force_original_aspect_ratio=decrease:force_divisible_by=2',
        '-c:v',
        'mjpeg',
        '-q:v',
        '4',
        '-f',
        'image2pipe',
        'pipe:1'
      ],
      { windowsHide: true, timeout: 10_000, maxBuffer: 512 * 1024, encoding: 'buffer' }
    )
  ])
  let durationSeconds: number | null = null
  if (metadata.status === 'fulfilled') {
    const media = record(JSON.parse(metadata.value.stdout))
    const video =
      Array.isArray(media.streams) &&
      media.streams.find((value: unknown) => record(value).codec_type === 'video')
    if (!video) throw new Error('所选文件没有可读取的视频画面。')
    const duration = Number(record(media.format).duration ?? record(video).duration)
    if (Number.isFinite(duration) && duration > 0) durationSeconds = duration
  }
  const thumbnail =
    preview.status === 'fulfilled' && preview.value.stdout.length
      ? 'data:image/jpeg;base64,' + preview.value.stdout.toString('base64')
      : null
  return { durationSeconds, thumbnail }
}

interface ScopedStudio {
  reader: DouyinRead
  publisher: DouyinPublisher
  gate: Promise<unknown>
}

const studios = new Map<string, ScopedStudio>()

function studioFor(brandId: string): ScopedStudio {
  const existing = studios.get(brandId)
  if (existing) return existing
  const scoped = brandId !== OWNER_CREATOR_ID
  const run = creatorDouyinCommand(brandId)
  const reader = new DouyinRead(run, cliInstalled, scoped)
  const publisher = new DouyinPublisher({
    run,
    assertAvailable: assertCliVideoPublishAvailable,
    account: (withLabel) => reader.account(withLabel),
    journalDir: () => join(app.getPath('userData'), 'douyin-studio', 'submissions'),
    tempDir: douyinStagingDirectory,
    media: readMedia
  })
  const studio = { reader, publisher, gate: Promise.resolve() }
  studios.set(brandId, studio)
  return studio
}

export function withDouyinStudio<T>(
  brandId: unknown,
  operation: (studio: Pick<ScopedStudio, 'reader' | 'publisher'>) => Promise<T>,
  readOnly = false
): Promise<T> {
  return trackCreatorOperation(async () => {
    const accounts = getCreatorAccounts()
    const enqueue = (id: string): Promise<T> => {
      const studio = studioFor(id)
      const result = studio.gate.then(async () => {
        accounts.requireActive(id)
        try {
          return await operation(studio)
        } finally {
          accounts.requireActive(id)
        }
      })
      studio.gate = result.catch(() => undefined)
      return result
    }
    return readOnly
      ? enqueue(accounts.requireActive(brandId).id)
      : accounts.withActive(brandId, (brand) => enqueue(brand.id))
  })
}

export function registerDouyinStudioIpc(mainWindow: () => BrowserWindow | null): void {
  initializeCreatorCli()
  void douyinStagingDirectory().catch(() => console.error('[Douyin] 投稿暂存目录初始化失败'))
  ipcMain.handle('douyinStudio:installCli', (event) => {
    requireMainWindow(event, mainWindow())
    return trackCreatorOperation(() => installOfficialCli((url, options) => net.fetch(url, options)))
  })
  ipcMain.handle('douyinStudio:openInstallGuide', async (event) => {
    requireMainWindow(event, mainWindow())
    await shell.openExternal(
      'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md'
    )
  })
  const handle = (
    action: keyof DouyinStudioAPI,
    operation: (
      studio: Pick<ScopedStudio, 'reader' | 'publisher'>,
      window: BrowserWindow,
      input: unknown
    ) => Promise<unknown>,
    readOnly = false
  ): void => {
    ipcMain.handle('douyinStudio:' + action, (event, brandId: unknown, input: unknown) => {
      const window = requireMainWindow(event, mainWindow())
      return withDouyinStudio(brandId, (studio) => operation(studio, window, input), readOnly)
    })
  }

  handle('account', ({ reader }) => reader.account(), true)
  handle('publishCapability', () => cliVideoPublishCapability(), true)
  handle('beginLogin', ({ reader }) => reader.login(true))
  handle('completeLogin', ({ reader }) => reader.login(false))
  handle('topics', ({ reader }, _window, input) => reader.topics(input), true)
  handle('works', ({ reader }, _window, input) => reader.works(input), true)
  handle('comments', ({ reader }, _window, input) => reader.comments(input), true)
  handle('pickClip', async ({ publisher }, window) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: '选择要投稿的本地视频',
      properties: ['openFile'],
      filters: [{ name: '视频文件', extensions: videoExtensions }]
    })
    return canceled || !filePaths[0] ? null : publisher.clip(filePaths[0])
  })
  handle('preview', ({ publisher }, _window, input) => publisher.preview(input))
  handle('submit', ({ publisher }, _window, input) => publisher.submit(input))
}
