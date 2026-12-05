import { isCloudPlatform, type AiFlowRef } from '../../../shared/aitoearn'
import type { CreatorBrand } from '../../../shared/creator-accounts'
import type {
  DistributionHandoff,
  DistributionPlatform,
  WebVideoCreatorStatus
} from '../../../shared/distribution'
import { aiBrowser, cloudAccount } from '../aitoearn'

export type WebVideoPublishResult =
  | { state: 'submitted'; message: string; workId?: string; url?: string }
  | { state: 'failed' | 'unknown'; message: string }

export type WebVideoMaterials = Pick<DistributionHandoff, 'job' | 'mediaPaths' | 'coverPath'>
export type WebVideoPublisher = (
  materials: WebVideoMaterials,
  progress: (message: string, tracking?: AiFlowRef) => void
) => Promise<WebVideoPublishResult>

export async function checkWebVideoCreator(
  brand: CreatorBrand,
  platform: DistributionPlatform,
  signal: AbortSignal
): Promise<WebVideoCreatorStatus> {
  try {
    if (!isCloudPlatform(platform)) return await aiBrowser().check(brand.id, platform, signal)
    const { cloud, account } = cloudAccount(brand.id, platform)
    const [, rules] = await Promise.all([
      cloud.verify(account, signal),
      cloud.rules(platform, signal)
    ])
    return {
      ready: true,
      verifiedAccountId: account.id,
      ...rules,
      message: 'AiToEarn 已授权账号 ' + account.name
    }
  } catch (error) {
    return {
      ready: false,
      message: error instanceof Error ? error.message : '无法检查 AiToEarn 登录。'
    }
  }
}

export function publishWebVideo(
  brand: CreatorBrand,
  signal: AbortSignal,
  expectedAccountId: string
): WebVideoPublisher {
  return async (materials, progress) => {
    const platform = materials.job.platform
    if (!isCloudPlatform(platform)) {
      if ((platform === 'weixin' || platform === 'xiaohongshu') && !materials.coverPath)
        return {
          state: 'failed',
          message: '视频号和小红书的 AiToEarn 投稿需要一张封面，请选择或制作封面。'
        }
      if (
        platform === 'douyin' &&
        ([...materials.job.title].length > 30 || [...materials.job.body].length > 1000)
      )
        return {
          state: 'failed',
          message: '抖音标题限 30 字，正文限 1000 字，请在平台设置中调整。'
        }
      return aiBrowser().publish(brand.id, expectedAccountId, materials, signal, progress)
    }
    try {
      const { cloud, account } = cloudAccount(brand.id, platform)
      if (account.id !== expectedAccountId) throw new Error('所选账号已更改，请重新核对后发布。')
      return await cloud.publish(platform, account, materials, signal, progress)
    } catch (error) {
      return {
        state: 'failed',
        message: error instanceof Error ? error.message : 'AiToEarn 配置不可用。'
      }
    }
  }
}
