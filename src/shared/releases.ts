export interface AppAnnouncement {
  title: string
  body: string
}

export interface AppRelease extends AppAnnouncement {
  version: string
  publishedAt: string | null
  url: string
  installer: { name: string; url: string } | null
}

export interface AppReleaseStatus {
  currentVersion: string
  repository: string | null
  hasToken: boolean
  state: 'idle' | 'checking' | 'unconfigured' | 'current' | 'update-available' | 'error'
  checkedAt: string | null
  message: string | null
  announcement: AppAnnouncement
  release: AppRelease | null
}

export type AppReleaseLink = 'release' | 'installer'

export interface ReleasesAPI {
  getStatus: () => Promise<AppReleaseStatus>
  check: () => Promise<AppReleaseStatus>
  setRepository: (input: string) => Promise<AppReleaseStatus>
  setToken: (input: string) => Promise<AppReleaseStatus>
  openLink: (kind: AppReleaseLink) => Promise<void>
  onStatus: (listener: (status: AppReleaseStatus) => void) => () => void
}
