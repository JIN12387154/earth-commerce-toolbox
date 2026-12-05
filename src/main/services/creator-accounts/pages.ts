import type { CreatorPageInput, PlatformId } from '../../../shared/creator-accounts'
import { isBrandId } from './store'

const pages: Record<
  PlatformId,
  { name: string; account: string; video: string; images: string; hosts: string[] }
> = {
  douyin: {
    name: '抖音',
    account: 'https://creator.douyin.com/creator-micro/home',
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
    hosts: ['creator.xiaohongshu.com', 'creator.rednote.com', 'www.xiaohongshu.com']
  },
  weixin: {
    name: '视频号',
    account: 'https://channels.weixin.qq.com/platform',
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

export function isCreatorPublishOrigin(platform: PlatformId, value: string): boolean {
  if (!allowedCreatorNavigation(platform, value)) return false
  const origin = new URL(value).origin
  return origin === new URL(pages[platform].video).origin ||
    (platform === 'xiaohongshu' && origin === 'https://creator.rednote.com')
}

/** A background upload check must leave the user's interactive QR challenge alone. */
export function isCreatorLoginAddress(platform: PlatformId, value: string): boolean {
  if (!allowedCreatorNavigation(platform, value)) return false
  const url = new URL(value)
  if (!isCreatorPublishOrigin(platform, value)) return true
  return /\/(?:login|passport|signin|auth)(?:\.html?)?(?:\/|$)/i.test(url.pathname) ||
    (platform === 'douyin' && url.pathname === '/')
}

export function allowCreatorLoginStorage(
  platform: PlatformId,
  permission: string,
  topUrl: string,
  requestingUrl: string,
  embeddingOrigin?: string
): boolean {
  return (platform === 'douyin' || platform === 'weixin') &&
    permission === 'storage-access' &&
    isCreatorPublishOrigin(platform, topUrl) &&
    allowedCreatorNavigation(platform, requestingUrl) &&
    (embeddingOrigin === undefined || allowedCreatorNavigation(platform, embeddingOrigin))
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
