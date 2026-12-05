import { createHash, randomUUID } from 'node:crypto'
import { isCoverTemplateId, type CoverRecipe } from '../../../shared/cover-studio'
import {
  distributionPlatforms,
  type DistributionDraft,
  type DistributionKind,
  type DistributionPlatform,
  type DistributionTarget
} from '../../../shared/distribution'
import { DistributionStore, now, type StoredJob } from './store'

const idPattern = /^[\w-]{1,160}$/
export const maxImages = 30

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('投稿参数格式无效。')
  return value as Record<string, unknown>
}

export function asId(value: unknown): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('投稿对象标识无效。')
  return value
}

export function asText(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.includes('\0') || [...value].length > max)
    throw new Error(`请输入有效的文本，最多 ${max} 个字符。`)
  return value
}

export function asIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > maxImages) throw new Error('请选择 1–30 份素材。')
  const ids = value.map(asId)
  if (new Set(ids).size !== ids.length) throw new Error('请移除重复的素材。')
  return ids
}

function optionalId(value: unknown): string | null | undefined {
  return value === undefined || value === null ? value : asId(value)
}

export function asCoverTimeMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('视频取帧时间必须是大于或等于 0 的整数毫秒。')
  return value
}

function readCoverHighlights(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 3) throw new Error('封面要点最多填写 3 条。')
  return Array.from(value, (line) => asText(line, 80))
}

export function readImageFocus(value: unknown): { x: number; y: number } {
  const { x, y } = asRecord(value)
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    x < 0 ||
    x > 1 ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    y < 0 ||
    y > 1
  )
    throw new Error('图片裁切焦点需在 0 到 1 之间。')
  return { x, y }
}

function readCoverRecipe(value: unknown): CoverRecipe {
  const {
    title,
    subtitle,
    template,
    sourceId,
    useModel,
    lastCoverId,
    frameTimeMs,
    highlights,
    focus
  } = asRecord(value)
  if (template !== 'auto' && !isCoverTemplateId(template)) throw new Error('请选择有效的封面模板。')
  if (useModel !== undefined && typeof useModel !== 'boolean') throw new Error('封面模型选项无效。')
  const source = sourceId === null ? null : asId(sourceId)
  const point = focus == null ? undefined : readImageFocus(focus)
  return {
    title: asText(title, 1000),
    subtitle: asText(subtitle, 1000),
    template,
    sourceId: source,
    ...(useModel === undefined ? {} : { useModel }),
    ...(lastCoverId === undefined ? {} : { lastCoverId: asId(lastCoverId) }),
    ...(frameTimeMs === undefined ? {} : { frameTimeMs: asCoverTimeMs(frameTimeMs) }),
    ...(highlights === undefined ? {} : { highlights: readCoverHighlights(highlights) }),
    ...(source && point ? { focus: point } : {})
  }
}

function readTarget(raw: unknown, kind: DistributionKind): DistributionTarget {
  const target = asRecord(raw)
  if (!distributionPlatforms.includes(target.platform as DistributionPlatform))
    throw new Error('投稿平台无效。')
  const platform = target.platform as DistributionPlatform
  const mode = target.mode ?? 'web'
  if (mode !== 'web' && (mode !== 'douyin-cli' || platform !== 'douyin' || kind !== 'video'))
    throw new Error('该平台和素材类型需使用官方创作台交接。')
  const visibility = target.visibility ?? 1
  if (visibility !== 0 && visibility !== 1 && visibility !== 2)
    throw new Error('投稿可见范围无效。')
  return {
    platform,
    ...(target.title === undefined ? {} : { title: asText(target.title, 1000) }),
    ...(target.body === undefined ? {} : { body: asText(target.body, 25_000) }),
    ...(target.mediaIds === undefined ? {} : { mediaIds: asIds(target.mediaIds) }),
    ...(target.coverId === undefined ? {} : { coverId: optionalId(target.coverId) }),
    ...(platform === 'bilibili' && kind === 'video' && target.bilibiliCategory
      ? { bilibiliCategory: asText(target.bilibiliCategory, 80) }
      : {}),
    ...(platform === 'bilibili' && kind === 'video' && target.bilibiliCopyright === 2 ? {bilibiliCopyright:2 as const,bilibiliSource:asText(target.bilibiliSource ?? '',500)}:{}),
    mode,
    visibility
  }
}

export function readDraft(input: unknown): DistributionDraft {
  const draft = asRecord(input)
  const { kind } = draft
  if (kind !== 'video' && kind !== 'images') throw new Error('请选择视频或图文。')
  if (!Array.isArray(draft.targets) || draft.targets.length > distributionPlatforms.length)
    throw new Error('请选择投稿平台。')
  const targets = draft.targets.map((target) => readTarget(target, kind))
  if (new Set(targets.map(({ platform }) => platform)).size !== targets.length)
    throw new Error('同一稿件中的投稿平台不可重复。')
  return {
    id: asId(draft.id),
    kind,
    title: asText(draft.title, 1000),
    body: asText(draft.body, 25_000),
    mediaIds: asIds(draft.mediaIds),
    coverId: optionalId(draft.coverId),
    ...(draft.coverRecipe === undefined ? {} : { coverRecipe: readCoverRecipe(draft.coverRecipe) }),
    targets,
    updatedAt: now()
  }
}

function validateAssets(
  store: DistributionStore,
  brand: string,
  kind: DistributionKind,
  mediaIds: string[],
  coverId: string | null
): void {
  if (kind === 'video' && mediaIds.length > 1) throw new Error('一条视频稿件只允许一个视频。')
  const expected = kind === 'video' ? 'video' : 'image'
  for (const id of mediaIds) {
    if (store.media(brand, id).kind !== expected) throw new Error('所选素材与稿件类型不符。')
  }
  if (coverId && store.media(brand, coverId).kind !== 'image') throw new Error('封面必须是图片。')
}

export function validateDraft(
  store: DistributionStore,
  brand: string,
  draft: DistributionDraft
): void {
  validateAssets(store, brand, draft.kind, draft.mediaIds, draft.coverId ?? null)
  if (draft.coverRecipe?.sourceId) {
    const media = store.media(brand, draft.coverRecipe.sourceId)
    if (media.kind === 'image' && (draft.coverRecipe.frameTimeMs ?? 0) !== 0)
      throw new Error('图片素材无需选择视频帧。')
  }
  if (draft.coverRecipe?.lastCoverId) {
    const cover = store.media(brand, draft.coverRecipe.lastCoverId)
    if (cover.kind !== 'image' || cover.source !== 'generated')
      throw new Error('该稿件的封面目录需要关联本行业已制作的图片。')
  }
  for (const target of draft.targets) {
    validateAssets(
      store,
      brand,
      draft.kind,
      target.mediaIds ?? draft.mediaIds,
      target.coverId === undefined ? (draft.coverId ?? null) : target.coverId
    )
  }
}

export function jobCaption(job: Pick<StoredJob, 'title' | 'body'>): string {
  return [job.title, job.body].filter((text) => text.trim()).join('\n\n')
}

export function jobFromDraft(draft: DistributionDraft, target: DistributionTarget): StoredJob {
  const payload = {
    draftId: draft.id,
    platform: target.platform,
    kind: draft.kind,
    title: target.title ?? draft.title,
    body: target.body ?? draft.body,
    mediaIds: target.mediaIds ?? draft.mediaIds,
    coverId: target.coverId === undefined ? (draft.coverId ?? null) : target.coverId,
    ...(target.bilibiliCategory ? { bilibiliCategory: target.bilibiliCategory } : {}),
    ...(target.bilibiliCopyright === 2 ? {bilibiliCopyright:2 as const,bilibiliSource:target.bilibiliSource}:{}),
    mode: target.mode ?? ('web' as const),
    visibility: target.mode === 'douyin-cli' ? (target.visibility ?? 1) : (1 as const)
  }
  const caption = jobCaption(payload)
  if (!caption || !payload.mediaIds.length) throw new Error('每个平台都需要文案和投稿素材。')
  if (payload.mode === 'douyin-cli' && ([...caption].length > 1000 || payload.coverId))
    throw new Error('抖音 CLI 支持最多 1000 字的合并文案。稿件含自定义封面时请选择官方网页。')
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  return {
    ...payload,
    id: randomUUID(),
    fingerprint,
    state: 'queued',
    message: payload.mode === 'web' ? '等待准备本机投稿材料。' : '等待抖音预览和提交确认。',
    createdAt: draft.updatedAt,
    updatedAt: draft.updatedAt
  }
}
