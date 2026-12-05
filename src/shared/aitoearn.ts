import type { DistributionPlatform } from './distribution'

export const aiOrigin = 'http://127.0.0.1:43820'
export const aiExtensionStore =
  'https://chromewebstore.google.com/detail/aitoearn-extension/hnmocdhmnfgcjnedmdgfefcobideaeja'
export const aiKeysUrl = 'https://aitoearn.cn/zh-CN/developer/api-keys'
export const aiPlatform = {
  douyin: 'douyin',
  xiaohongshu: 'xhs',
  weixin: 'wxSph',
  kuaishou: 'KWAI',
  bilibili: 'bilibili'
} as const
export type CloudPlatform = 'kuaishou' | 'bilibili'
export function isCloudPlatform(platform: DistributionPlatform): platform is CloudPlatform {
  return platform === 'kuaishou' || platform === 'bilibili'
}

export interface AiAccount {
  id: string
  name: string
  platform: CloudPlatform
}
export interface AiSetup {
  connected: boolean
  hasKey: boolean
  accounts: Partial<Record<CloudPlatform, AiAccount>>
}
export interface AiCategory {
  id: string
  name: string
}
export interface AiFlowRef {
  flowId: string
  accountId: string
  taskId?: string
}

export function uploadLimitMessage(bytes: number, limit: number): string {
  return `视频为 ${(bytes / 1024 ** 2).toFixed(1)} MiB，此通道上限 ${Math.floor(limit / 1024 ** 2)} MiB。请在平台设置里单独选择较小的成片。`
}
