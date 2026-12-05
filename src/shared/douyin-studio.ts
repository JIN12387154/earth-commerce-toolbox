export interface DouyinAccount {
  installed: boolean
  loggedIn: boolean
  /** Local hash of the account identity, used for account-specific drafts. */
  accountKey: string | null
  label: string | null
  expiresAt: string | null
}

export interface DouyinPublishCapability {
  state: 'available' | 'unsupported' | 'unverified' | 'not-installed'
  version?: string
}

export function douyinPublishLimitation(capability: DouyinPublishCapability): string {
  switch (capability.state) {
    case 'available':
      return ''
    case 'unsupported':
      return `抖音 CLI${capability.version ? ` ${capability.version}` : ''} 缺少视频上传或发布命令。`
    case 'not-installed':
      return '本机尚未安装抖音 CLI。'
    case 'unverified':
      return '暂时无法核对抖音 CLI 的视频投稿能力。'
  }
}

export interface DouyinLogin {
  status: 'pending' | 'success'
  qrImage?: string
  expiresAt?: string
  retryAfterSeconds?: number
}

export interface DouyinTopic {
  id: string
  title: string
  author: string
  summary: string
  publishedAt: string | null
  likes: number | null
  url: string
}

export type DouyinTopicSearchResult =
  | { state: 'results'; items: DouyinTopic[] }
  | { state: 'browser' }

export interface DouyinWork {
  id: string
  title: string
  publishedAt: string | null
  likes: number | null
  favorites: number | null
  comments: number | null
  shares: number | null
  url: string
}

export interface DouyinComment {
  id: string
  author: string
  text: string
  publishedAt: string | null
  likes: number | null
}

export interface DouyinPage<T> {
  items: T[]
  nextCursor: string | null
}

export type DouyinVisibility = 0 | 1 | 2

export interface DouyinClip {
  fileKey: string
  fileName: string
  bytes: number
  durationSeconds: number | null
  thumbnail: string | null
}

export interface DouyinPublishDraft {
  fileKey: string
  title: string
  visibility: DouyinVisibility
}

export interface DouyinPublishPreview {
  ticket: string
  account: string
  file: DouyinClip
  title: string
  visibility: DouyinVisibility
}

export interface DouyinPublishResult {
  state: 'submitted' | 'unknown' | 'failed'
  message: string
  workId?: string
  url?: string
}

export interface DouyinStudioAPI {
  account(): Promise<DouyinAccount>
  publishCapability(): Promise<DouyinPublishCapability>
  installCli(): Promise<void>
  openInstallGuide(): Promise<void>
  beginLogin(): Promise<DouyinLogin>
  completeLogin(): Promise<DouyinLogin>
  topics(input: { keyword: string; sort: 'likes' | 'latest' }): Promise<DouyinTopicSearchResult>
  works(cursor?: string): Promise<DouyinPage<DouyinWork>>
  comments(input: { workId: string; cursor?: string }): Promise<DouyinPage<DouyinComment>>
  pickClip(): Promise<DouyinClip | null>
  preview(draft: DouyinPublishDraft): Promise<DouyinPublishPreview>
  submit(ticket: string): Promise<DouyinPublishResult>
}
