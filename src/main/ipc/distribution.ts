import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { CreatorBrand } from '../../shared/creator-accounts'
import { distributionPlatforms, type DistributionAPI, type DistributionPlatform } from '../../shared/distribution'
import { createClientFor } from '../services/ai/providers'
import { getCreatorAccounts } from '../services/creator-accounts'
import { creatorOperationsSignal, trackCreatorOperation } from '../services/creator-accounts/cli-scope'
import { openCreatorPage } from '../services/creator-accounts/windows'
import { asId, asRecord, jobCaption, maxImages } from '../services/distribution/drafts'
import { planCover } from '../services/distribution/cover-studio'
import { mediaExtensions } from '../services/distribution/media'
import { DistributionQueue } from '../services/distribution/queue'
import { DistributionStore } from '../services/distribution/store'
import { isCloudPlatform } from '../../shared/aitoearn'
import { pollCloudReceipt } from '../services/aitoearn'
import { checkWebVideoCreator, publishWebVideo } from '../services/distribution/web-publish'
import { ffmpegPath, ffprobePath } from '../utils/ffmpeg-path'
import { withDouyinStudio } from './douyin-studio'
import { requireMainWindow } from './main-window'

export function registerDistributionIpc(mainWindow: () => BrowserWindow | null): void {
  let queue: DistributionQueue | undefined
  const getQueue = (): DistributionQueue =>
    (queue ??= new DistributionQueue(
      new DistributionStore(join(app.getPath('userData'), 'distribution')),
      ffmpegPath,
      ffprobePath
    ))

  const handle = <K extends keyof DistributionAPI>(
    action: K,
    operation: (
      queue: DistributionQueue,
      window: BrowserWindow,
      brand: CreatorBrand,
      input: Record<string, unknown>
    ) => ReturnType<DistributionAPI[K]> | Awaited<ReturnType<DistributionAPI[K]>>
  ): void => {
    ipcMain.handle('distribution:' + action, async (event, value: unknown) => {
      const window = requireMainWindow(event, mainWindow())
      const input = asRecord(value)
      const accounts = getCreatorAccounts()
      if (
        action === 'list' ||
        action === 'thumbnail' ||
        action === 'coverSource' ||
        action === 'coverVideoInfo' ||
        action === 'planCover'
      ) {
        const brand = accounts.requireActive(input.brandId)
        const result = await operation(getQueue(), window, brand, input)
        accounts.requireActive(brand.id)
        return result
      }
      return accounts.withActive(input.brandId, async (brand) =>
        operation(getQueue(), window, brand, input)
      )
    })
  }

  handle('list', (queue, _window, brand) => queue.list(brand.id))
  handle('pickMedia', async (queue, window, brand, input) => {
    const { kind } = input
    if (kind !== 'video' && kind !== 'image') throw new Error('请选择视频或图片。')
    const replaceId = input.replaceId === undefined ? undefined : asId(input.replaceId)
    const result = await dialog.showOpenDialog(window, {
      title: replaceId
        ? '重新定位本机素材'
        : kind === 'video'
          ? '选择一条投稿视频'
          : '选择投稿图片',
      properties: kind === 'image' && !replaceId ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: kind === 'image' ? '图片' : '视频', extensions: mediaExtensions[kind] }]
    })
    if (result.canceled || !result.filePaths.length) return []
    if (result.filePaths.length > maxImages) throw new Error('一次最多选择 30 张图片。')
    return queue.addLocal(brand.id, result.filePaths, kind, replaceId)
  })


  handle('saveDraft', (queue, _window, brand, input) => queue.saveDraft(brand.id, input.draft))
  handle('enqueue', (queue, _window, brand, input) =>
    queue.enqueue(brand.id, input.draft, input.platforms, input.douyinMode)
  )
  handle('generateImages', (queue, _window, brand, input) => queue.generateImages(brand.id, input))
  handle('thumbnail', (queue, _window, brand, input) => queue.thumbnail(brand.id, input))
  handle('coverSource', (queue, _window, brand, input) => queue.coverSource(brand.id, input))
  handle('coverVideoInfo', (queue, _window, brand, input) => queue.coverVideoInfo(brand.id, input))
  handle('planCover', (_queue, _window, _brand, input) => planCover(input, createClientFor))
  handle('saveCovers', (queue, _window, brand, input) => queue.saveCovers(brand.id, input))
  handle('revealMedia', async (queue, _window, brand, input) => {
    shell.showItemInFolder(await queue.mediaPath(brand.id, asId(input.mediaId)))
  })
  handle('prepareWeb', (queue, _window, brand, input) =>
    queue.prepareWeb(brand.id, asId(input.jobId))
  )
  handle('openWeb', async (queue, _window, brand, input) => {
    const id = asId(input.jobId)
    queue.ensureWebOpening(brand.id, id)
    const materials = await queue.prepareWeb(brand.id, id)
    queue.ensureWebOpening(brand.id, id)
    await openCreatorPage(brand, materials.job.platform, 'publish', materials.job.kind, id)
    return { ...materials, job: queue.webOpened(brand.id, id) }
  })
  handle('publishWebVideo', (queue, window, brand, input) =>
    trackCreatorOperation(() => queue.publishWebVideo(
      brand.id,
      asId(input.jobId),
      publishWebVideo(brand, creatorOperationsSignal, typeof input.expectedAccountId === 'string' ? input.expectedAccountId : ''),
      (job) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.send('distribution:job-update', { brandId: brand.id, job })
        }
      }
    ))
  )
  handle('refreshAiReceipt', (queue,_window,brand,input) => {
    const id=asId(input.jobId), { platform }=queue.job(brand.id,id)
    if (!isCloudPlatform(platform)) throw new Error('此任务没有 AiToEarn 开放平台流水。')
    return queue.refreshAiReceipt(brand.id,id,ref => pollCloudReceipt(brand.id,platform,ref))
  })
  handle('checkWebVideoCreator', (_queue, _window, brand, input) => {
    const platform = input.platform as DistributionPlatform
    if (!distributionPlatforms.includes(platform)) throw new Error('投稿平台无效。')
    return trackCreatorOperation(async () => {
      const result = await checkWebVideoCreator(brand, platform, creatorOperationsSignal)
      const reason = result.ready ? 'ready' : /超时|30 秒/.test(result.message) ? 'timeout'
        : /暂未出现上传入口/.test(result.message) ? 'upload-entry-missing'
        : /验证/.test(result.message) ? 'verification' : /登录/.test(result.message) ? 'sign-in' : 'unavailable'
      console.log('[CreatorLogin]', platform, reason)
      return result
    })
  })
  handle('reveal', async (queue, _window, brand, input) => {
    const material = await queue.prepareWeb(brand.id, asId(input.jobId))
    const index = input.index ?? 0
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0)
      throw new Error('素材序号无效。')
    const field = input.field ?? 'media'
    if (field !== 'copy' && field !== 'media' && field !== 'cover')
      throw new Error('请选择材料类型。')
    const selected =
      field === 'copy'
        ? material.copyPath
        : field === 'cover'
          ? material.coverPath
          : material.mediaPaths[index]
    if (!selected) throw new Error('这条任务没有这份材料。')
    shell.showItemInFolder(selected)
  })
  handle('copy', async (queue, _window, brand, input) => {
    const id = asId(input.jobId)
    const field = input.field
    if (field === 'mediaPaths' || field === 'coverPath') {
      const material = await queue.prepareWeb(brand.id, id)
      const paths =
        field === 'mediaPaths' ? material.mediaPaths : [material.coverPath].filter(Boolean)
      if (!paths.length) throw new Error('这条任务没有这份材料。')
      await clipboard.writeText(
        paths.length === 1 ? String(paths[0]) : paths.map((path) => `"${path}"`).join(' ')
      )
      return
    }
    if (field !== 'title' && field !== 'body' && field !== 'all') throw new Error('文案字段无效。')
    const job = queue.job(brand.id, id)
    await clipboard.writeText(field === 'all' ? jobCaption(job) : job[field])
  })
  handle('recordManual', (queue, _window, brand, input) =>
    queue.recordManual(brand.id, asId(input.jobId), input)
  )
  handle('previewDouyin', (queue, _window, brand, input) =>
    withDouyinStudio(brand.id, ({ publisher }) =>
      queue.previewDouyin(brand.id, asId(input.jobId), publisher)
    )
  )
  handle('submitDouyin', (queue, _window, brand, input) =>
    withDouyinStudio(brand.id, ({ publisher }) =>
      queue.submitDouyin(brand.id, asId(input.jobId), asId(input.ticket), publisher)
    )
  )
}
