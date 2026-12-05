import type { CreatorBrand } from '../../../shared/creator-accounts'
import type {
  DistributionHandoff,
  DistributionPlatform,
  WebVideoCreatorStatus
} from '../../../shared/distribution'
import { socialAccount, socialPublish } from '../social-publisher'

export type WebVideoPublishResult =
  | { state: 'submitted'; message: string; workId?: string; url?: string }
  | { state: 'failed' | 'unknown'; message: string }
export type WebVideoMaterials = Pick<DistributionHandoff, 'job' | 'mediaPaths' | 'coverPath'>
export type WebVideoPublisher = (
  materials: WebVideoMaterials,
  progress: (message: string) => void
) => Promise<WebVideoPublishResult>

export function checkWebVideoCreator(
  brand: CreatorBrand,
  platform: DistributionPlatform,
  signal: AbortSignal
): Promise<WebVideoCreatorStatus> {
  return socialAccount(brand, platform, 'check', signal)
}
export function publishWebVideo(
  brand: CreatorBrand,
  signal: AbortSignal,
  expectedAccountId: string
): WebVideoPublisher {
  return (materials, progress) =>
    socialPublish(brand, expectedAccountId, materials, signal, progress)
}
