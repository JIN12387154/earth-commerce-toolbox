import {
  distributionPlatforms,
  type DistributionImagePreset,
  type DistributionDraft,
  type DistributionDraftInput,
  type DistributionJob,
  type DistributionMedia,
  type DistributionPlatform,
  type DistributionTarget
} from '../../../../shared/distribution'
import type { DouyinVisibility } from '@shared/douyin-studio'

export const visibilityNames: Record<DouyinVisibility, string> = {
  0: '公开',
  1: '仅自己',
  2: '好友'
}

export const platformMarks: Record<DistributionPlatform, string> = {
  douyin: '抖',
  kuaishou: '快',
  xiaohongshu: '红',
  weixin: '视',
  bilibili: 'B'
}

export function freshDraft(kind: DistributionDraftInput['kind'] = 'video'): DistributionDraftInput {
  return {
    id: crypto.randomUUID(),
    kind,
    title: '',
    body: '',
    mediaIds: [],
    coverId: null,
    targets: distributionPlatforms.map((platform) => ({
      platform,
      mode: platform === 'douyin' && kind === 'video' ? 'douyin-cli' : 'web',
      visibility: 1
    }))
  }
}

export function targetFor(
  draft: DistributionDraftInput,
  platform: DistributionPlatform,
  authorized = true
): DistributionTarget {
  const target = draft.targets.find((item) => item.platform === platform) ?? { platform }
  return {
    ...target,
    mode:
      authorized &&
      platform === 'douyin' &&
      draft.kind === 'video' &&
      !(target.coverId === undefined ? draft.coverId : target.coverId) &&
      target.mode === 'douyin-cli'
        ? 'douyin-cli'
        : 'web',
    visibility: target.visibility ?? 1
  }
}

export function updateTarget(
  draft: DistributionDraftInput,
  target: DistributionTarget
): DistributionDraftInput {
  return {
    ...draft,
    targets: [...draft.targets.filter((item) => item.platform !== target.platform), target]
  }
}

export function validateTarget(
  draft: DistributionDraftInput,
  platform: DistributionPlatform,
  media: DistributionMedia[]
): string {
  const target = targetFor(draft, platform)
  if (!(target.title ?? draft.title).trim()) return '请填写标题'
  const ids = target.mediaIds ?? draft.mediaIds
  if (!ids.length) return draft.kind === 'video' ? '请选择成片' : '请选择图集素材'
  const expected = draft.kind === 'video' ? 'video' : 'image'
  if (ids.some((id) => !media.some((item) => item.id === id && item.kind === expected)))
    return '请重新选择素材'
  if (draft.kind === 'video' && ids.length !== 1) return '视频投稿需要一条成片'
  const coverId = target.coverId === undefined ? draft.coverId : target.coverId
  if (coverId && !media.some((item) => item.id === coverId && item.kind === 'image'))
    return '请重新选择封面'
  return ''
}

export function describeJob(job?: DistributionJob): { text: string; tone: string } {
  if (!job) return { text: '未开始', tone: '' }
  switch (job.state) {
    case 'queued':
      return { text: '待继续', tone: 'blue' }
    case 'handed_off':
      return { text: '已打开 · 待在平台发布', tone: 'amber' }
    case 'submitting':
      return { text: '官方接口处理中', tone: 'blue' }
    case 'submitted':
      return {
        text: job.receipt?.source === 'manual' ? '本人登记 · 已发布' : '官方回执 · 已受理',
        tone: 'green'
      }
    case 'unknown':
      return { text: '结果待核对', tone: 'amber' }
    case 'failed':
      return { text: '该项未完成', tone: 'red' }
  }
}

export function draftInput(
  draft: DistributionDraft | DistributionDraftInput
): DistributionDraftInput {
  return {
    id: draft.id,
    kind: draft.kind,
    title: draft.title,
    body: draft.body,
    mediaIds: draft.mediaIds,
    coverId: draft.coverId,
    ...(draft.coverRecipe === undefined ? {} : { coverRecipe: draft.coverRecipe }),
    targets: draft.targets
  }
}

export function applyGeneratedCovers(
  draft: DistributionDraftInput,
  selected: readonly DistributionPlatform[],
  covers: Record<DistributionImagePreset, string>
): DistributionDraftInput {
  const videoPresets: Record<DistributionPlatform, DistributionImagePreset> = {
    douyin: 'story',
    kuaishou: 'story',
    weixin: 'story',
    xiaohongshu: 'portrait',
    bilibili: 'bili'
  }
  return selected.reduce((current, platform) => {
    const target = current.targets.find((item) => item.platform === platform) ?? { platform }
    const preset = draft.kind === 'images' ? 'portrait' : videoPresets[platform]
    return updateTarget(current, { ...target, coverId: covers[preset] })
  }, draft)
}
