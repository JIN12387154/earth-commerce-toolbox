import type { DouyinPublishPreview, DouyinVisibility } from './douyin-studio'
import type { AiFlowRef } from './aitoearn'
import type { CoverPlan, CoverRecipe } from './cover-studio'

export const distributionPlatforms = [
  'douyin',
  'kuaishou',
  'xiaohongshu',
  'weixin',
  'bilibili'
] as const
export type DistributionPlatform = (typeof distributionPlatforms)[number]
export type DistributionKind = 'video' | 'images'
export type DistributionMediaKind = 'video' | 'image'

export const distributionImagePresets = {
  portrait: { width: 1080, height: 1440 },
  story: { width: 1080, height: 1920 },
  landscape: { width: 1920, height: 1080 },
  bili: { width: 1146, height: 717 }
} as const
export type DistributionImagePreset = keyof typeof distributionImagePresets

export interface DistributionMedia {
  id: string
  kind: DistributionMediaKind
  name: string
  source: 'local' | 'library' | 'generated'
  available: boolean
  bytes: number
}

export interface DistributionTarget {
  platform: DistributionPlatform
  title?: string
  body?: string
  mediaIds?: string[]
  coverId?: string | null
  bilibiliCategory?: string
  bilibiliCopyright?: 1 | 2
  bilibiliSource?: string
  mode?: 'web' | 'douyin-cli'
  visibility?: DouyinVisibility
}

export interface DistributionDraftInput {
  id: string
  kind: DistributionKind
  title: string
  body: string
  mediaIds: string[]
  coverId?: string | null
  coverRecipe?: CoverRecipe
  targets: DistributionTarget[]
}

export interface DistributionDraft extends DistributionDraftInput {
  updatedAt: string
}

export type DistributionJobState =
  | 'queued'
  | 'handed_off'
  | 'submitting'
  | 'submitted'
  | 'unknown'
  | 'failed'

export interface DistributionReceipt {
  source: 'platform' | 'manual'
  message: string
  workId?: string
  url?: string
  recordedAt: string
}

export interface DistributionJob {
  id: string
  draftId: string
  platform: DistributionPlatform
  kind: DistributionKind
  title: string
  body: string
  mediaIds: string[]
  coverId: string | null
  bilibiliCategory?: string
  bilibiliCopyright?: 1 | 2
  bilibiliSource?: string
  mode: 'web' | 'douyin-cli'
  visibility: DouyinVisibility
  state: DistributionJobState
  message: string
  browserPublish?: boolean
  aiFlow?: AiFlowRef
  receipt?: DistributionReceipt
  createdAt: string
  updatedAt: string
}

export interface DistributionHandoff {
  job: DistributionJob
  folder: string
  mediaPaths: string[]
  coverPath: string | null
  copyPath: string
}

export interface WebVideoCreatorStatus {
  maxVideoBytes?: number
  coverRequired?: boolean
  ready: boolean
  verifiedAccountId?: string
  message: string
}

export interface DistributionAPI {
  onJobUpdate(callback: (event: { brandId: string; job: DistributionJob }) => void): () => void
  /** Time starts at the first video PTS. Between PTS values use the following frame; at the end use the final frame. */
  coverSource(input: {
    brandId: string
    mediaId: string
    timeMs?: number
    /** Use a 512 px long edge for previews, with the same frame selection as the default 2048 px output. */
    preview?: boolean
  }): Promise<string>
  coverVideoInfo(input: {
    brandId: string
    mediaId: string
  }): Promise<{ durationMs: number; frameStepMs: number }>
  planCover(input: {
    brandId: string
    title: string
    subtitle: string
    hasSource: boolean
  }): Promise<CoverPlan>
  saveCovers(input: {
    brandId: string
    title: string
    images: { preset: DistributionImagePreset; dataUrl: string }[]
  }): Promise<{ preset: DistributionImagePreset; media: DistributionMedia }[]>
  list(input: { brandId: string }): Promise<{
    drafts: DistributionDraft[]
    media: DistributionMedia[]
    jobs: DistributionJob[]
  }>
  pickMedia(input: {
    brandId: string
    kind: DistributionMediaKind
    replaceId?: string
  }): Promise<DistributionMedia[]>
  saveDraft(input: { brandId: string; draft: DistributionDraftInput }): Promise<DistributionDraft>
  enqueue(input: {
    brandId: string
    draft: DistributionDraftInput
    platforms?: DistributionPlatform[]
    douyinMode?: DistributionJob['mode']
  }): Promise<DistributionJob[]>
  generateImages(input: {
    brandId: string
    mediaIds: string[]
    preset: DistributionImagePreset
    focus?: { x: number; y: number }
  }): Promise<DistributionMedia[]>
  thumbnail(input: {
    brandId: string
    mediaId: string
    preset?: DistributionImagePreset
    focus?: { x: number; y: number }
  }): Promise<string | null>
  revealMedia(input: { brandId: string; mediaId: string }): Promise<void>
  prepareWeb(input: { brandId: string; jobId: string }): Promise<DistributionHandoff>
  openWeb(input: { brandId: string; jobId: string }): Promise<DistributionHandoff>
  checkWebVideoCreator(input: { brandId: string; platform: DistributionPlatform }): Promise<WebVideoCreatorStatus>
  publishWebVideo(input: { brandId: string; jobId: string; expectedAccountId: string }): Promise<DistributionJob>
  refreshAiReceipt(input: { brandId: string; jobId: string }): Promise<DistributionJob>
  reveal(input: {
    brandId: string
    jobId: string
    field?: 'copy' | 'media' | 'cover'
    index?: number
  }): Promise<void>
  copy(input: {
    brandId: string
    jobId: string
    field: 'title' | 'body' | 'all' | 'mediaPaths' | 'coverPath'
  }): Promise<void>
  recordManual(input: {
    brandId: string
    jobId: string
    state: 'submitted' | 'failed' | 'unknown'
    message?: string
    workId?: string
    url?: string
  }): Promise<DistributionJob>
  previewDouyin(input: { brandId: string; jobId: string }): Promise<DouyinPublishPreview>
  submitDouyin(input: { brandId: string; jobId: string; ticket: string }): Promise<DistributionJob>
}
