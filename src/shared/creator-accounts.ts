import type { AiAccount, AiCategory, AiSetup, CloudPlatform } from './aitoearn'

export const CREATOR_ACCOUNT_PLATFORMS = [
  'douyin',
  'kuaishou',
  'xiaohongshu',
  'weixin',
  'bilibili'
] as const
export type PlatformId = (typeof CREATOR_ACCOUNT_PLATFORMS)[number]

export const OWNER_CREATOR_ID = 'owner'

export interface CreatorBrand {
  id: string
  name: string
  style: string
  labels: Partial<Record<PlatformId, string>>
}

export interface CreatorState {
  activeId: string
  brands: CreatorBrand[]
}

export interface CreatorPageInput {
  brandId: string
  platform: PlatformId
  mode: 'account' | 'publish'
  kind?: 'video' | 'images'
}

export interface CreatorAccountsAPI {
  aiSetup(brandId: string): Promise<AiSetup>
  aiOpen(input: { brandId: string; destination: 'connect' | 'extension' | 'keys' | 'center' }): Promise<void>
  aiKey(input: { brandId: string; key: string }): Promise<AiSetup>
  aiAccounts(brandId: string): Promise<AiAccount[]>
  aiSelect(input: {brandId: string; platform: CloudPlatform; accountId: string}): Promise<AiSetup>
  aiCategories(brandId: string): Promise<AiCategory[]>
  aiLogin(input: {brandId: string; platform: PlatformId}): Promise<void>
  list(): Promise<CreatorState>
  create(input: { name: string; style: string }): Promise<CreatorState>
  update(input: { brandId: string; name: string; style: string }): Promise<CreatorState>
  switchTo(brandId: string): Promise<CreatorState>
  setLabel(input: { brandId: string; platform: PlatformId; label: string }): Promise<CreatorState>
  open(input: CreatorPageInput): Promise<void>
}

export function isCreatorPlatform(value: unknown): value is PlatformId {
  return CREATOR_ACCOUNT_PLATFORMS.some((platform) => value === platform)
}
