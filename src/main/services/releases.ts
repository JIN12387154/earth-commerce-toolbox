import type { AppRelease } from '../../shared/releases'

const applicationTagPrefix = 'earth-commerce-toolbox-'
const stableVersion = /^(?:v)?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/i

export function githubRepository(input: string): string | null {
  const match =
    /^(?:https:\/\/github\.com\/)?([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,104})\/?$/i.exec(
      input.trim()
    )
  if (!match) return null
  const name = match[2].replace(/\.git$/i, '')
  if (!name || name === '.' || name === '..' || name.length > 100) return null
  return `${match[1]}/${name}`
}

function versionParts(version: string): number[] | null {
  const match = stableVersion.exec(version)
  return match ? match.slice(1).map(Number) : null
}

function compareVersions(a: number[], b: number[]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

export function isNewerRelease(version: string, current: string): boolean {
  const stable = versionParts(version)
  const [installedCore] = current.split(/[+-]/)
  const installed = versionParts(installedCore)
  if (!stable || !installed) throw new Error('无法比较应用版本。')
  const difference = compareVersions(stable, installed)
  return difference > 0 || (difference === 0 && current.startsWith(`${installedCore}-`))
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function shortText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  // The renderer displays these strings as text, with no Markdown or HTML execution.
  const text = value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim()
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

function installerAsset(
  value: unknown,
  repository: string,
  tag: string,
  version: string,
  arch: string
): AppRelease['installer'] {
  if (!Array.isArray(value)) return null
  const setupName =
    /^(earth-commerce-toolbox|earthcommercetoolbox|地球带货工具箱)[ -]+setup[ -]+v?(\d+\.\d+\.\d+)(?:[ -]+(x64|amd64|arm64|ia32|universal))?\.exe$/i
  let universal: AppRelease['installer'] = null
  for (const entry of value) {
    const asset = object(entry)
    if (
      !asset ||
      asset.state !== 'uploaded' ||
      typeof asset.name !== 'string' ||
      typeof asset.size !== 'number' ||
      asset.size <= 0
    )
      continue
    const name = asset.name
    const match = setupName.exec(name)
    if (!match || match[2] !== version) continue
    const url = trustedAssetUrl(asset.browser_download_url, repository, tag, name)
    if (!url) continue
    const assetArch = match[3]?.toLowerCase().replace('amd64', 'x64')
    if (assetArch === arch) return { name, url }
    if (!assetArch || assetArch === 'universal') universal ??= { name, url }
  }
  return universal
}

function trustedAssetUrl(
  value: unknown,
  repository: string,
  tag: string,
  name: string
): string | null {
  if (typeof value !== 'string') return null
  const prefix = `/${repository}/releases/download/`.toLowerCase()
  try {
    const url = new URL(value)
    if (
      url.origin !== 'https://github.com' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null
    }
    if (!url.pathname.toLowerCase().startsWith(prefix)) return null
    const path = url.pathname.slice(prefix.length).split('/').map(decodeURIComponent)
    return path.length === 2 && path[0] === tag && path[1] === name ? url.href : null
  } catch {
    return null
  }
}

export function selectAppRelease(
  payload: unknown,
  repository: string,
  platform: string,
  arch: string
): AppRelease | null {
  if (!Array.isArray(payload)) throw new Error('GitHub 返回了无法识别的发布数据。')
  let selected: { entry: Record<string, unknown>; tag: string; parts: number[] } | null = null
  for (const value of payload) {
    const entry = object(value)
    if (
      !entry ||
      entry.draft !== false ||
      entry.prerelease !== false ||
      typeof entry.tag_name !== 'string'
    ) {
      continue
    }
    const tag = entry.tag_name
    const parts = versionParts(
      tag.toLowerCase().startsWith(applicationTagPrefix)
        ? tag.slice(applicationTagPrefix.length)
        : tag
    )
    if (parts && (!selected || compareVersions(parts, selected.parts) > 0)) {
      selected = { entry, tag, parts }
    }
  }
  if (!selected) return null
  const { entry, tag, parts } = selected
  const version = parts.join('.')
  return {
    version,
    title: shortText(entry.name, 120) || `v${version} 发布说明`,
    body: shortText(entry.body, 6000),
    publishedAt:
      typeof entry.published_at === 'string' && Number.isFinite(Date.parse(entry.published_at))
        ? entry.published_at
        : null,
    url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(tag)}`,
    installer:
      platform === 'win32' ? installerAsset(entry.assets, repository, tag, version, arch) : null
  }
}
