import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type {
  DistributionAPI,
  DistributionDraft,
  DistributionHandoff,
  DistributionImagePreset,
  DistributionJob,
  DistributionMedia,
  DistributionMediaKind,
  DistributionPlatform
} from '../../../shared/distribution'
import { distributionImagePresets } from '../../../shared/distribution'
import type { DouyinPublishPreview } from '../../../shared/douyin-studio'
import type { DouyinPublisher } from '../douyin-studio/publish'
import type { AiFlowRef } from '../../../shared/aitoearn'
import type { WebVideoPublisher, WebVideoPublishResult } from './web-publish'
import { DistributionCopies } from './copies'
import { saveCovers } from './cover-studio'
import { readCoverVideoMetadata, type CoverVideoMetadata } from './cover-video'
import {
  asCoverTimeMs,
  asId,
  asIds,
  asText,
  jobCaption,
  jobFromDraft,
  readDraft,
  readImageFocus,
  validateDraft
} from './drafts'
import {
  inspectMedia,
  mediaFileVersion,
  renderCoverSource,
  renderJpeg,
  renderThumbnail,
  requireMedia,
  syncMaterial,
  unchanged
} from './media'
import {
  DistributionStore,
  jobView,
  mediaView,
  now,
  type StoredCopy,
  type StoredJob,
  type StoredMedia
} from './store'

const receiptHosts: Record<DistributionPlatform, string[]> = {
  douyin: ['douyin.com', 'iesdouyin.com'],
  kuaishou: ['kuaishou.com', 'gifshow.com'],
  xiaohongshu: ['xiaohongshu.com', 'xhslink.com'],
  weixin: ['weixin.qq.com', 'wechat.com'],
  bilibili: ['bilibili.com', 'b23.tv']
}
const materialCopyName = '投稿文案.txt'

function receiptUrl(input: unknown, platform: DistributionPlatform): string | undefined {
  if (!input) return undefined
  const text = asText(input, 2000)
  const url = URL.canParse(text) ? new URL(text) : null
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !receiptHosts[platform].some(
      (host) => url.hostname === host || url.hostname.endsWith('.' + host)
    )
  )
    throw new Error('请填写该平台的 HTTPS 作品链接。')
  return url.href
}

function imagePreset(value: unknown): DistributionImagePreset {
  if (typeof value !== 'string' || !Object.hasOwn(distributionImagePresets, value))
    throw new Error('请选择图像导出尺寸。')
  return value as DistributionImagePreset
}

function imageFocus(input: unknown): { x: number; y: number } {
  return input === undefined ? { x: 0.5, y: 0.5 } : readImageFocus(input)
}

export class DistributionQueue {
  private readonly previews = new Map<
    string,
    {
      brand: string
      jobId: string
      mediaVersion: string
      expiresAt: number
    }
  >()
  private readonly handoffs = new Map<string, Promise<DistributionHandoff>>()
  private readonly browserPublishes = new Set<string>()
  private readonly copies: DistributionCopies
  private readonly thumbnails = new Map<string, Promise<string | null>>()
  private thumbnailWork = Promise.resolve<string | null>(null)
  private readonly coverVideos = new Map<string, Promise<CoverVideoMetadata>>()
  private readonly coverFrames = new Map<string, Promise<string>>()
  private readonly coverPreviews = new Map<string, string>()

  constructor(
    private readonly store: DistributionStore,
    private readonly ffmpeg: string,
    private readonly ffprobe = join(dirname(ffmpeg), 'ffprobe' + extname(ffmpeg))
  ) {
    this.copies = new DistributionCopies(store)
  }

  async list(brand: string): Promise<{
    drafts: DistributionDraft[]
    media: DistributionMedia[]
    jobs: DistributionJob[]
  }> {
    const drafts = this.store.drafts(brand)
    const jobs = this.store.jobs(brand).map(jobView)
    const media = await Promise.all(
      this.store.mediaList(brand).map(async (asset) => mediaView(asset, await unchanged(asset)))
    )
    return { drafts, media, jobs }
  }

  async addLocal(
    brand: string,
    paths: string[],
    kind: DistributionMediaKind,
    replaceId?: string
  ): Promise<DistributionMedia[]> {
    const prior = replaceId ? this.store.media(brand, asId(replaceId)) : null
    if (prior && (kind !== prior.kind || paths.length !== 1))
      throw new Error('请选择同类型的一份文件重新定位。')
    if (prior && (await unchanged(prior)))
      throw new Error('原素材仍可用。更换内容时请添加一份新素材。')
    const files = await Promise.all(
      paths.map((path) => inspectMedia(path, kind, 'local', prior?.id))
    )
    this.store.putMedia(brand, files, prior?.version)
    return files.map((file) => mediaView(file, true))
  }

  saveDraft(brand: string, input: unknown): DistributionDraft {
    const draft = readDraft(input)
    return this.store.transaction(() => {
      validateDraft(this.store, brand, draft)
      return this.store.putDraft(brand, draft)
    })
  }

  enqueue(
    brand: string,
    input: unknown,
    platforms?: unknown,
    douyinMode?: unknown
  ): DistributionJob[] {
    const draft = readDraft(input)
    if (
      platforms !== undefined &&
      (!Array.isArray(platforms) ||
        platforms.some((platform) => !draft.targets.some((target) => target.platform === platform)))
    )
      throw new Error('请从当前稿件中选择投稿平台。')
    const targets = draft.targets.filter(
      (target) => platforms === undefined || (platforms as unknown[]).includes(target.platform)
    )
    if (!targets.length) throw new Error('请至少选择一个投稿平台。')
    if (
      douyinMode !== undefined &&
      (!targets.some(({ platform }) => platform === 'douyin') ||
        (douyinMode !== 'web' && (douyinMode !== 'douyin-cli' || draft.kind !== 'video')))
    )
      throw new Error('抖音本次投稿方式无效。')
    return this.store.transaction(() => {
      validateDraft(this.store, brand, draft)
      const jobs = targets.map((target) =>
        jobFromDraft(
          draft,
          target.platform === 'douyin' && douyinMode ? { ...target, mode: douyinMode } : target
        )
      )
      this.store.putDraft(brand, draft)
      return jobs.map((job) => jobView(this.store.queuedJob(brand, job)))
    })
  }

  async generateImages(
    brand: string,
    input: Record<string, unknown>
  ): Promise<DistributionMedia[]> {
    const ids = asIds(input.mediaIds)
    if (!ids.length) throw new Error('请选择需要处理的素材。')
    const preset = imagePreset(input.preset)
    const focus = imageFocus(input.focus)
    const inputs = ids.map((id) => this.store.media(brand, id))
    const generated: StoredMedia[] = []
    try {
      for (const asset of inputs) {
        generated.push(await renderJpeg(this.ffmpeg, asset, this.store.root, preset, focus))
      }
      this.store.putMedia(brand, generated)
      return generated.map((image) => mediaView(image, true))
    } catch (error) {
      await Promise.all(
        generated.map((file) => rm(file.path, { force: true }).catch(() => undefined))
      )
      throw error
    }
  }

  async thumbnail(brand: string, input: Record<string, unknown>): Promise<string | null> {
    const media = this.store.media(brand, asId(input.mediaId))
    const preset = input.preset === undefined ? undefined : imagePreset(input.preset)
    const focus = imageFocus(input.focus)
    if (!(await unchanged(media))) return null
    const key = [brand, media.id, media.version, preset, focus.x, focus.y].join(':')
    const cached = this.thumbnails.get(key)
    if (cached) return cached
    const oldest = this.thumbnails.keys().next()
    if (this.thumbnails.size >= 64 && !oldest.done) this.thumbnails.delete(oldest.value)
    this.thumbnailWork = this.thumbnailWork
      .then(() => renderThumbnail(this.ffmpeg, media, preset, focus))
      .catch(() => null)
    this.thumbnails.set(key, this.thumbnailWork)
    return this.thumbnailWork
  }

  async coverSource(brand: string, input: Record<string, unknown>): Promise<string> {
    const media = this.store.media(brand, asId(input.mediaId))
    const timeMs = input.timeMs === undefined ? 0 : asCoverTimeMs(input.timeMs)
    if (timeMs && media.kind !== 'video') throw new Error('图片素材无需选择视频帧。')
    if (input.preview !== undefined && typeof input.preview !== 'boolean')
      throw new Error('封面预览参数无效。')
    const preview = input.preview === true
    await requireMedia(media)
    const key = JSON.stringify([brand, media.id, media.version, timeMs, preview])
    const cached = this.coverPreviews.get(key)
    if (cached) {
      this.coverPreviews.delete(key)
      this.coverPreviews.set(key, cached)
      return cached
    }
    const pending = this.coverFrames.get(key)
    if (pending) return pending
    const operation = (async () => {
      const maxEdge = preview ? 512 : 2048
      let video: { start: number; end: number; position: number } | undefined
      if (timeMs) {
        const { start, end, durationMs } = await this.videoMetadata(brand, media)
        if (timeMs > durationMs) throw new Error('所选时间超出主视频画面的时长。')
        video = { start, end, position: start + timeMs / 1000 }
      }
      const image = await renderCoverSource(this.ffmpeg, media, video, maxEdge)
      if (preview) {
        const oldest = this.coverPreviews.keys().next()
        if (this.coverPreviews.size >= 16 && !oldest.done) this.coverPreviews.delete(oldest.value)
        this.coverPreviews.set(key, image)
      }
      return image
    })().finally(() => this.coverFrames.delete(key))
    this.coverFrames.set(key, operation)
    return operation
  }

  async coverVideoInfo(
    brand: string,
    input: Record<string, unknown>
  ): ReturnType<DistributionAPI['coverVideoInfo']> {
    const media = this.store.media(brand, asId(input.mediaId))
    if (media.kind !== 'video') throw new Error('请选择可取帧的视频素材。')
    const { durationMs, frameStepMs } = await this.videoMetadata(brand, media)
    return { durationMs, frameStepMs }
  }

  private async videoMetadata(brand: string, media: StoredMedia): Promise<CoverVideoMetadata> {
    await requireMedia(media)
    const key = JSON.stringify([brand, media.id, media.version])
    let pending = this.coverVideos.get(key)
    if (!pending) {
      const oldest = this.coverVideos.keys().next()
      if (this.coverVideos.size >= 32 && !oldest.done) this.coverVideos.delete(oldest.value)
      pending = readCoverVideoMetadata(this.ffprobe, media.path).catch(() => {
        this.coverVideos.delete(key)
        throw new Error('无法读取主视频画面的时长，请确认素材可以播放。')
      })
      this.coverVideos.set(key, pending)
    }
    try {
      return await pending
    } finally {
      await requireMedia(media)
    }
  }

  saveCovers(
    brand: string,
    input: Record<string, unknown>
  ): ReturnType<DistributionAPI['saveCovers']> {
    return saveCovers(this.store, this.ffmpeg, brand, input)
  }

  async mediaPath(brand: string, id: string): Promise<string> {
    return (await requireMedia(this.store.media(brand, id))).path
  }

  job(brand: string, id: string): DistributionJob {
    return jobView(this.store.job(brand, id))
  }

  prepareWeb(brand: string, id: string): Promise<DistributionHandoff> {
    const key = `${brand}:${id}`
    const pending = this.handoffs.get(key)
    if (pending) return pending
    const operation = this.buildWebMaterials(brand, id).finally(() => this.handoffs.delete(key))
    this.handoffs.set(key, operation)
    return operation
  }

  ensureWebOpening(brand: string, id: string): void {
    this.assertWebCanOpen(this.store.job(brand, id))
  }

  webOpened(brand: string, id: string): DistributionJob {
    return jobView(
      this.store.updateJob(brand, id, (job) => {
        this.assertWebCanOpen(job)
        if (job.state === 'handed_off') return job
        return {
          ...job,
          state: 'handed_off',
          message: '已打开该行业的官方创作台。请核对网页登录账号，上传材料并在网页发布，完成后可登记结果。',
          updatedAt: now()
        }
      })
    )
  }

  private finishAiJob(brand: string, id: string, result: WebVideoPublishResult): DistributionJob {
    return jobView(this.store.updateJob(brand, id, previous => {
      if (previous.state === 'submitted') return previous
      let url: string | undefined
      if (result.state === 'submitted' && result.url) {
        try { url = receiptUrl(result.url, previous.platform) } catch { /* Ignore an unrecognized external link. */ }
        if (!url && !result.workId) result = {state:'unknown',message:'AiToEarn 返回的作品链接无法核对。'}
      }
      return { ...previous,state:result.state,message:result.message,ownerPid:undefined,updatedAt:now(),
        receipt:result.state === 'submitted' ? {source:'platform', message:result.message,workId:result.workId,url,recordedAt:now()} : undefined }
    }))
  }

  async refreshAiReceipt(brand:string,id:string,resolve:(ref:AiFlowRef)=>Promise<WebVideoPublishResult | undefined>):Promise<DistributionJob> {
    const job=this.store.job(brand,id)
    if (job.state !== 'unknown' || !job.aiFlow) return jobView(job)
    const result=await resolve(job.aiFlow)
    return result ? this.finishAiJob(brand,id,result) : this.job(brand,id)
  }

  async publishWebVideo(
    brand: string,
    id: string,
    publisher: WebVideoPublisher,
    notify: (job: DistributionJob) => void
  ): Promise<DistributionJob> {
    const job = this.store.job(brand, id)
    if (job.kind !== 'video' || job.mode !== 'web') throw new Error('当前任务不能使用网页视频发布。')
    if (['submitting', 'submitted', 'unknown'].includes(job.state)) return jobView(job)
    const key = `${brand}/${job.platform}`
    if (this.browserPublishes.has(key)) throw new Error('这个平台正在处理本档案的另一项投稿。')
    this.browserPublishes.add(key)
    try {
      const copyCurrent = async (mediaId: string): Promise<string> => {
        const media = await requireMedia(this.store.media(brand, mediaId))
        return this.copies.path(await this.copies.get(brand, media))
      }
      const [video, coverPath] = await Promise.all([
        copyCurrent(job.mediaIds[0]),
        job.coverId ? copyCurrent(job.coverId) : Promise.resolve(null)
      ])
      let claimed = false
      const started = this.store.updateJob(brand, id, (previous) => {
        if (['submitting', 'submitted', 'unknown'].includes(previous.state)) return previous
        claimed = true
        return {
          ...previous,
          state: 'submitting',
          browserPublish: true,
          message: '正在检查 AiToEarn 发布账号。',
          aiFlow: undefined,
          receipt: undefined,
          ownerPid: process.pid,
          updatedAt: now()
        }
      })
      if (!claimed) return jobView(started)
      const update = (message: string, tracking?: AiFlowRef): void => {
        const next = this.store.updateJob(brand, id, (previous) => ({
          ...previous,
          message,
          ...(tracking ? { aiFlow: { ...tracking } } : {}),
          updatedAt: now()
        }))
        notify(jobView(next))
      }
      notify(jobView(started))
      const result = await publisher({ job: jobView(job), mediaPaths: [video], coverPath }, update).catch(() => ({
        state: 'unknown' as const,
        message: '网页发布意外中断。请先到作品列表核对。'
      }))
      const finished = this.finishAiJob(brand,id,result)
      notify(finished)
      return finished
    } finally {
      this.browserPublishes.delete(key)
    }
  }

  recordManual(brand: string, id: string, input: Record<string, unknown>): DistributionJob {
    const { state } = input
    if (state !== 'submitted' && state !== 'failed' && state !== 'unknown')
      throw new Error('请选择要登记的投稿结果。')
    const message = input.message ? asText(input.message, 500) : ''
    const workId = input.workId ? asText(input.workId, 250) : ''
    return jobView(
      this.store.updateJob(brand, id, (job) => {
        const url = receiptUrl(input.url, job.platform)
        if (job.state === 'submitted') return job
        if (job.mode === 'douyin-cli' && (job.state !== 'unknown' || state === 'failed'))
          throw new Error('抖音 CLI 结果由官方回执记录。待核对的任务可在确认后登记已投稿。')
        if (job.mode === 'web' && !['handed_off', 'unknown', 'failed'].includes(job.state))
          throw new Error('请先进入官方创作台，再登记手动投稿结果。')
        const summary =
          state === 'submitted'
            ? '已由你确认在创作台完成投稿。'
            : state === 'failed'
              ? '已由你登记投稿失败。'
              : '已由你登记结果待核对。'
        return {
          ...job,
          state,
          message: summary,
          receipt: {
            source: 'manual',
            message: message || summary,
            ...(workId ? { workId } : {}),
            ...(url ? { url } : {}),
            recordedAt: now()
          },
          updatedAt: now()
        }
      })
    )
  }

  async previewDouyin(
    brand: string,
    id: string,
    publisher: DouyinPublisher
  ): Promise<DouyinPublishPreview> {
    const job = this.store.job(brand, id)
    this.assertDouyinPreview(job)
    const media = await requireMedia(this.store.media(brand, job.mediaIds[0]))
    const clip = await publisher.clip(media.path)
    const preview = await publisher.preview({
      fileKey: clip.fileKey,
      title: jobCaption(job),
      visibility: job.visibility
    })
    const current = Date.now()
    for (const [ticket, session] of this.previews) {
      if (session.expiresAt <= current || (session.brand === brand && session.jobId === id))
        this.previews.delete(ticket)
    }
    this.previews.set(preview.ticket, {
      brand,
      jobId: id,
      mediaVersion: media.version,
      expiresAt: current + 10 * 60_000
    })
    return preview
  }

  async submitDouyin(
    brand: string,
    id: string,
    ticket: string,
    publisher: DouyinPublisher
  ): Promise<DistributionJob> {
    const job = this.store.job(brand, id)
    if (['submitting', 'submitted', 'unknown'].includes(job.state)) return jobView(job)
    const preview = this.previews.get(ticket)
    if (
      !preview ||
      preview.brand !== brand ||
      preview.jobId !== id ||
      preview.expiresAt <= Date.now()
    )
      throw new Error('请重新预览当前任务，再单独确认抖音提交。')
    this.previews.delete(ticket)
    const media = await requireMedia(this.store.media(brand, job.mediaIds[0]))
    if (media.version !== preview.mediaVersion) throw new Error('素材已替换，请重新预览。')
    let claimed = false
    const started = this.store.updateJob(brand, id, (previous) => {
      if (['submitting', 'submitted', 'unknown'].includes(previous.state)) return previous
      this.assertDouyinPreview(previous)
      if (this.store.media(brand, previous.mediaIds[0]).version !== preview.mediaVersion)
        throw new Error('素材已替换，请重新预览。')
      claimed = true
      return {
        ...previous,
        state: 'submitting',
        message: '抖音官方 CLI 正在处理投稿。',
        ownerPid: process.pid,
        updatedAt: now()
      }
    })
    if (!claimed) return jobView(started)
    const result = await publisher.submit(ticket).catch(
      () =>
        ({
          state: 'unknown',
          message: '抖音投稿中断，结果待核对。请先到该账号的作品列表查看。'
        }) as const
    )
    return jobView(
      this.store.updateJob(brand, id, (previous) => ({
        ...previous,
        state: result.state,
        message: result.message,
        ownerPid: undefined,
        receipt:
          result.state === 'submitted'
            ? {
                source: 'platform',
                message: result.message,
                ...('workId' in result && result.workId ? { workId: result.workId } : {}),
                ...('url' in result && result.url ? { url: result.url } : {}),
                recordedAt: now()
              }
            : undefined,
        updatedAt: now()
      }))
    )
  }

  private assertDouyinPreview(job: StoredJob): void {
    if (
      job.mode !== 'douyin-cli' ||
      job.platform !== 'douyin' ||
      job.kind !== 'video' ||
      (job.state !== 'queued' && job.state !== 'failed')
    )
      throw new Error('当前任务无法重新进行抖音 CLI 投稿。')
  }

  private assertWebCanOpen(job: StoredJob): void {
    if (job.mode !== 'web') throw new Error('这条任务使用抖音官方 CLI。')
    if (job.state === 'unknown' || job.state === 'submitted' || job.state === 'submitting')
      throw new Error('请在该账号的官方作品列表核对，避免重复投稿。')
  }

  private async buildWebMaterials(brand: string, id: string): Promise<DistributionHandoff> {
    const job = this.store.job(brand, id)
    if (job.mode !== 'web') throw new Error('这条任务使用抖音官方 CLI。')
    const existing = await this.readHandoff(job)
    if (existing) return existing
    const files = job.mediaIds.map((assetId) => this.store.media(brand, assetId))
    const cover = job.coverId ? this.store.media(brand, job.coverId) : null
    const mediaFiles: StoredCopy[] = []
    for (const file of files) mediaFiles.push(await this.copies.get(brand, file))
    const coverFile = cover ? await this.copies.get(brand, cover) : null
    const folderId = randomUUID()
    const folder = join(this.store.root, 'handoffs', id, folderId)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const mediaPaths = mediaFiles.map((file) => this.copies.path(file))
    const coverPath = coverFile ? this.copies.path(coverFile) : null
    const copyPath = join(folder, materialCopyName)
    try {
      await writeFile(copyPath, '\ufeff' + jobCaption(job), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600
      })
      const textVersion = await syncMaterial(copyPath)
      const next = this.store.updateJob(brand, id, (latest) => {
        // Another process may complete the same handoff before this copy is ready.
        if (latest.material?.folderId !== job.material?.folderId) return latest
        return {
          ...latest,
          material: { folderId, mediaFiles, coverFile, textVersion },
          message: latest.state === 'queued' ? '本机投稿材料已就绪。' : latest.message,
          updatedAt: now()
        }
      })
      if (next.material?.folderId !== folderId) {
        await rm(copyPath, { force: true }).catch(() => undefined)
        const other = await this.readHandoff(next)
        if (other) return other
        throw new Error('另一窗口已变更投稿材料，请重新准备。')
      }
      return { job: jobView(next), folder, mediaPaths, coverPath, copyPath }
    } catch (error) {
      await rm(copyPath, { force: true }).catch(() => undefined)
      throw error
    }
  }

  private async readHandoff(job: StoredJob): Promise<DistributionHandoff | null> {
    if (!job.material?.textVersion) return null
    const { folderId, mediaFiles, coverFile, textVersion } = job.material
    const folder = join(this.store.root, 'handoffs', job.id, folderId)
    const mediaPaths = mediaFiles.map((file) => this.copies.path(file))
    const coverPath = coverFile ? this.copies.path(coverFile) : null
    const copyPath = join(folder, materialCopyName)
    const text = await mediaFileVersion(copyPath).catch(() => null)
    if (text?.version !== textVersion) return null
    const available = await Promise.all(
      [...mediaFiles, ...(coverFile ? [coverFile] : [])].map((file) => this.copies.available(file))
    )
    if (available.includes(false)) return null
    return { job: jobView(job), folder, mediaPaths, coverPath, copyPath }
  }
}
