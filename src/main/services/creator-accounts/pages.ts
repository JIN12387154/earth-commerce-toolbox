import type { CreatorPageInput, PlatformId } from '../../../shared/creator-accounts'
import { isBrandId } from './store'

const pages: Record<
  PlatformId,
  { name: string; account: string; video: string; images: string; hosts: string[] }
> = {
  douyin: {
    name: '抖音',
    account: 'https://creator.douyin.com/',
    video: 'https://creator.douyin.com/creator-micro/content/upload',
    images: 'https://creator.douyin.com/creator-micro/content/upload',
    hosts: ['creator.douyin.com', 'sso.douyin.com', 'passport.douyin.com', 'sso.iesdouyin.com']
  },
  kuaishou: {
    name: '快手',
    account: 'https://cp.kuaishou.com/',
    video: 'https://cp.kuaishou.com/article/publish/video',
    images: 'https://cp.kuaishou.com/',
    hosts: ['cp.kuaishou.com', 'id.kuaishou.com', 'sso.kuaishou.com', 'passport.kuaishou.com']
  },
  xiaohongshu: {
    name: '小红书',
    account: 'https://creator.xiaohongshu.com/',
    video: 'https://creator.xiaohongshu.com/publish/publish?from=homepage&target=video',
    images: 'https://creator.xiaohongshu.com/publish/publish?source=official&target=image',
    hosts: ['creator.xiaohongshu.com', 'www.xiaohongshu.com']
  },
  weixin: {
    name: '视频号',
    account: 'https://channels.weixin.qq.com/',
    video: 'https://channels.weixin.qq.com/platform/post/create',
    images: 'https://channels.weixin.qq.com/',
    hosts: ['channels.weixin.qq.com', 'open.weixin.qq.com']
  },
  bilibili: {
    name: '哔哩哔哩',
    account: 'https://member.bilibili.com/',
    video: 'https://member.bilibili.com/platform/upload/video/frame',
    images: 'https://member.bilibili.com/',
    hosts: ['member.bilibili.com', 'passport.bilibili.com', 'www.bilibili.com']
  }
}

export function creatorPage(
  platform: PlatformId,
  mode: CreatorPageInput['mode'],
  kind: CreatorPageInput['kind'] = 'video'
): string {
  return pages[platform][mode === 'account' ? 'account' : kind]
}

export function creatorPlatformName(platform: PlatformId): string {
  return pages[platform].name
}

export function creatorPartition(brandId: string, platform: PlatformId): string {
  if (!isBrandId(brandId)) throw new Error('行业档案标识无效。')
  return `persist:earth-creator-v1-${brandId}-${platform}`
}

export function allowedCreatorNavigation(platform: PlatformId, value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      pages[platform].hosts.includes(url.hostname)
    )
  } catch {
    return false
  }
}
