import { describe, expect, it } from 'vitest'
import { distributionPlatforms } from '../../../../shared/distribution'
import { applyGeneratedCovers, draftInput, freshDraft, postingRoute, targetFor } from './distribution-form'

const covers = {
  portrait: 'portrait-cover',
  story: 'story-cover',
  landscape: 'landscape-cover',
  bili: 'bili-cover'
}

describe('投稿方式', () => {
  it('uses the creator page for an authorized CLI that only supports queries', () => {
    const draft = { ...freshDraft(), coverId: covers.story }
    expect(postingRoute(draft, 'douyin', { state: 'unsupported', version: '1.0.12' }, true)).toEqual({
      mode: 'web',
      detail: expect.stringContaining('1.0.12 缺少视频上传或发布命令')
    })
    expect(targetFor(draft, 'douyin').mode).toBe('douyin-cli')
    expect(draft.coverId).toBe(covers.story)
  })

  it('requires both verified support and authorization for coverless CLI video posting', () => {
    const draft = freshDraft()
    const available = { state: 'available' as const }
    expect(postingRoute(draft, 'douyin', available, true).mode).toBe('douyin-cli')
    expect(postingRoute(draft, 'douyin', available, false).mode).toBe('web')
    expect(postingRoute({ ...draft, coverId: covers.story }, 'douyin', available, true).mode).toBe('web')
    expect(postingRoute(freshDraft('images'), 'douyin', available, true).mode).toBe('web')
    expect(postingRoute(draft, 'bilibili', available, true).mode).toBe('web')
  })
})

describe('封面工作室草稿', () => {
  it('保留未完成配方、明确清空的要点和选帧时间', () => {
    const draft = {
      ...freshDraft(),
      coverRecipe: {
        title: '第一行\n第二行',
        subtitle: '',
        template: 'auto' as const,
        sourceId: 'original-video',
        frameTimeMs: 1245,
        highlights: [],
        focus: { x: 0.25, y: 0.75 },
        useModel: true,
        lastCoverId: covers.landscape
      }
    }
    expect(draftInput({ ...draft, updatedAt: '2026-12-04T00:00:00Z' })).toEqual(draft)
  })

  it('应用视频画幅并保留未选平台、通用封面和平台文案', () => {
    const base = freshDraft('video')
    const custom = {
      ...base,
      coverId: 'original-cover',
      mediaIds: ['original-video'],
      targets: base.targets.map((target) => ({
        ...target,
        title: target.platform,
        body: '正文',
        mediaIds: ['platform-video'],
        coverId: 'original-platform-cover'
      }))
    }
    const result = applyGeneratedCovers(
      custom,
      ['douyin', 'weixin', 'xiaohongshu', 'bilibili'],
      covers
    )
    expect(result.coverId).toEqual('original-cover')
    expect(result.mediaIds).toEqual(['original-video'])
    expect(
      Object.fromEntries(result.targets.map(({ platform, coverId }) => [platform, coverId]))
    ).toEqual({
      douyin: covers.story,
      kuaishou: 'original-platform-cover',
      xiaohongshu: covers.portrait,
      weixin: covers.story,
      bilibili: covers.bili
    })
    for (const { title, platform, body, mediaIds } of result.targets)
      expect({ title, body, mediaIds }).toEqual({
        title: platform,
        body: '正文',
        mediaIds: ['platform-video']
      })
  })

  it('图集使用 3:4；只保存本机时保留现有稿件目标设置', () => {
    const draft = freshDraft('images')
    const result = applyGeneratedCovers(draft, distributionPlatforms, covers)
    expect(result.targets.map(({ coverId }) => coverId)).toEqual(Array(5).fill(covers.portrait))
    expect(applyGeneratedCovers(draft, [], covers)).toBe(draft)
  })
})
