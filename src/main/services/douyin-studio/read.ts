import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import type {
  DouyinAccount,
  DouyinComment,
  DouyinLogin,
  DouyinPage,
  DouyinTopic,
  DouyinTopicSearchResult,
  DouyinWork
} from '../../../shared/douyin-studio'
import {
  assertBusinessSuccess,
  count,
  date,
  decimal,
  entries,
  OfficialCliUnknownCommandError,
  record,
  text,
  type OfficialCommand
} from './official-cli'

const approvedHosts = new Set(['www.douyin.com', 'douyin.com', 'v.douyin.com', 'www.iesdouyin.com'])
const searchPageSize = '20'
const sevenDaysMs = 7 * 86_400_000

export function douyinUrl(value: unknown): string {
  try {
    const url = new URL(text(value))
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !approvedHosts.has(url.hostname)
    )
      return ''
    const redirect = url.hostname === 'v.douyin.com' && /^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)
    const video = /^\/(?:(?:share\/)?(?:video|note))\/\d+\/?$/.test(url.pathname)
    if (!redirect && !video) return ''
    return url.origin + url.pathname
  } catch {
    return ''
  }
}

export function workUrl(id: string): string {
  return `https://www.douyin.com/video/${id}`
}

function nextCursor(value: unknown, hasMore: unknown, previous: string): string | null {
  if (hasMore !== true && hasMore !== 1) return null
  const cursor = decimal(value)
  return cursor && cursor !== previous ? cursor : null
}

function requireCursor(value: unknown, fallback = '0'): string {
  if (value === undefined) return fallback
  const cursor = typeof value === 'string' ? decimal(value) : ''
  if (!cursor) throw new Error('抖音分页位置无效。')
  return cursor
}

export async function qrImage(value: unknown): Promise<string | undefined> {
  const path = text(value)
  if (!isAbsolute(path) || extname(path).toLowerCase() !== '.png' || path.startsWith('\\\\'))
    return undefined
  const file = await open(path, 'r').catch(() => null)
  if (!file) return undefined
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size < 8 || info.size > 512 * 1024) return undefined
    const image = Buffer.alloc(info.size)
    const read = await file.read(image)
    if (read.bytesRead !== info.size || image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
      return undefined
    return 'data:image/png;base64,' + image.toString('base64')
  } finally {
    await file.close()
  }
}

export class DouyinRead {
  private pendingLogin: DouyinLogin | undefined
  private nextLoginPoll = 0
  private readonly workAccounts = new Map<string, string>()

  constructor(
    private readonly run: OfficialCommand,
    private readonly installed: () => boolean,
    private readonly scoped = false
  ) {}

  async account(withLabel = true): Promise<DouyinAccount> {
    const installed = this.installed()
    const empty = { installed, loggedIn: false, accountKey: null, label: null, expiresAt: null }
    if (!installed) return empty
    const result = await this.run(['auth', 'status'])
    const openId = text(result.open_id)
    if (!openId || result.logged_in !== true)
      return { ...empty, expiresAt: date(result.expires_at) }
    const accountKey = createHash('sha256')
      .update('earth-douyin-account:')
      .update(openId)
      .digest('hex')
    let label: string | null = null
    let expiresAt = date(result.expires_at)
    if (withLabel) {
      try {
        const payload = await this.run(['user', 'profile'])
        assertBusinessSuccess(payload)
        const info = record(record(payload.data).UserInfo)
        const current = await this.run(['auth', 'status'])
        if (text(current.open_id) !== openId || current.logged_in !== true)
          return { ...empty, expiresAt: date(current.expires_at) }
        label = text(info.Nickname).trim().slice(0, 180) || null
        expiresAt = date(current.expires_at)
      } catch {
        // Login remains valid when the optional nickname request fails.
      }
    }
    return { installed, loggedIn: true, accountKey, label, expiresAt }
  }

  async login(begin: boolean): Promise<DouyinLogin> {
    if (this.pendingLogin?.expiresAt && Date.parse(this.pendingLogin.expiresAt) <= Date.now()) {
      this.pendingLogin = undefined
      this.nextLoginPoll = 0
      if (!begin) throw new Error('二维码已过期，请重新获取。')
    }
    if (!begin && this.pendingLogin && Date.now() < this.nextLoginPoll) return this.pendingLogin
    if (
      begin &&
      this.pendingLogin?.expiresAt &&
      Date.parse(this.pendingLogin.expiresAt) > Date.now()
    )
      return this.pendingLogin
    const force = begin && (await this.account(false)).loggedIn
    const data = await this.run(
      ['auth', 'login', begin ? '--begin' : '--complete', ...(force ? ['--force'] : [])],
      { timeoutMs: 45_000 }
    )
    if (data.status === 'success') {
      this.pendingLogin = undefined
      this.nextLoginPoll = 0
      return { status: 'success' }
    }
    if (data.status !== 'pending') throw new Error('抖音官方 CLI 未返回登录状态。')
    const image = this.scoped
      ? text(data.qr_image_data) || undefined
      : await qrImage(data.qr_image_path)
    const retryAfterSeconds = count(data.retry_after_seconds) ?? undefined
    const expiresAt = date(data.expires_at) ?? (begin ? undefined : this.pendingLogin?.expiresAt)
    const qr = image ?? (begin ? undefined : this.pendingLogin?.qrImage)
    if (!qr) throw new Error('未能读取抖音官方 CLI 的登录二维码，请重新获取。')
    this.pendingLogin = { status: 'pending', qrImage: qr, expiresAt, retryAfterSeconds }
    this.nextLoginPoll = Date.now() + (retryAfterSeconds ?? 0) * 1000
    return this.pendingLogin
  }

  async topics(input: unknown): Promise<DouyinTopicSearchResult> {
    const args = record(input)
    const keyword = text(args.keyword).trim()
    if (
      !keyword ||
      [...keyword].length > 100 ||
      [...keyword].some((char) => char.charCodeAt(0) < 32)
    )
      throw new Error('请输入 1–100 个字符的选题关键词。')
    if (args.sort !== 'likes' && args.sort !== 'latest') throw new Error('选题排序无效。')
    if (this.scoped && !(await this.account(false)).accountKey)
      throw new Error('请先为当前行业扫码授权抖音官方 CLI。')
    const items = new Map<string, DouyinTopic>()
    const latest = Date.now()
    let cursor = '0'
    let searchId = ''
    // Results can contain repetitions, dead links, or fewer entries than requested.
    for (let page = 0; page < 3; page++) {
      let payload: Record<string, unknown>
      try {
        payload = await this.run([
          'search',
          'video',
          '--keyword=' + keyword,
          '--count',
          searchPageSize,
          '--publish-time',
          '7',
          '--sort-type',
          args.sort === 'likes' ? '1' : '2',
          '--cursor',
          cursor,
          ...(searchId ? ['--search-id=' + searchId] : [])
        ])
      } catch (error) {
        if (error instanceof OfficialCliUnknownCommandError) return { state: 'browser' }
        throw error
      }
      assertBusinessSuccess(payload)
      const result = record(payload.data)
      for (const item of entries(result.video_list)) {
        const video = record(item)
        const id = decimal(video.item_id)
        const title = text(video.title).trim()
        const publishedAt = date(video.create_time)
        const url = douyinUrl(video.link)
        if (
          !id ||
          !title ||
          !url ||
          !publishedAt ||
          Date.parse(publishedAt) < latest - sevenDaysMs ||
          Date.parse(publishedAt) > latest
        )
          continue
        items.set(id, {
          id,
          title,
          author: text(video.nickname),
          summary: text(video.high_quality_text).slice(0, 1200),
          publishedAt,
          likes: count(record(video.statistics).digg_count),
          url
        })
      }
      searchId ||= text(result.search_id)
      const next = nextCursor(result.cursor, result.has_more, cursor)
      if (items.size >= 5 || !next || !searchId) break
      cursor = next
    }
    return { state: 'results', items: [...items.values()] }
  }

  async works(input: unknown): Promise<DouyinPage<DouyinWork>> {
    const cursor = requireCursor(input, String(Date.now()))
    const account = await this.account(false)
    if (this.scoped && !account.accountKey) throw new Error('请先为当前行业扫码授权抖音官方 CLI。')
    const payload = await this.run(['video', 'list', '--count', '20', '--max-time', cursor])
    assertBusinessSuccess(payload)
    const result = record(payload.data)
    const items = entries(result.AwemeList).flatMap((value): DouyinWork[] => {
      const item = record(record(value).ItemInfo)
      const base = record(item.BaseInfo)
      const stats = record(item.StatisticsInfo)
      const id = decimal(base.Id)
      if (!id || id === '0') return []
      return [
        {
          id,
          title: text(base.ItemTitle) || text(base.Desc) || text(base.Caption),
          publishedAt: date(base.CreateTime),
          likes: count(stats.DiggCountI64),
          favorites: count(stats.CollectCount),
          comments: count(stats.CommentCountI64),
          shares: count(stats.ShareCountI64),
          url: douyinUrl(record(item.ShareInfo).Url) || workUrl(id)
        }
      ]
    })
    const current = await this.account(false)
    if (account.accountKey && current.accountKey !== account.accountKey)
      throw new Error('抖音授权账号已变更，请重新查询作品。')
    if (current.accountKey) {
      for (const item of items) this.workAccounts.set(item.id, current.accountKey)
      while (this.workAccounts.size > 500) {
        const oldest = this.workAccounts.keys().next()
        if (!oldest.done) this.workAccounts.delete(oldest.value)
      }
    }
    return { items, nextCursor: nextCursor(result.Cursor, result.HasMore, cursor) }
  }

  async comments(input: unknown): Promise<DouyinPage<DouyinComment>> {
    const args = record(input)
    const workId = decimal(text(args.workId))
    const cursor = requireCursor(args.cursor)
    if (!workId || workId === '0') throw new Error('抖音作品 ID 无效。')
    const knownAccount = this.workAccounts.get(workId)
    if (this.scoped && !knownAccount)
      throw new Error('请先打开当前抖音账号的作品列表，再选择要读评论的作品。')
    if (knownAccount && knownAccount !== (await this.account(false)).accountKey)
      throw new Error('这条作品来自上一个授权账号，请从当前账号作品中选择。')
    const payload = await this.run([
      'comment',
      'list',
      '--video-id',
      workId,
      '--page-size',
      '20',
      '--page-token',
      cursor
    ])
    const result = record(payload.result)
    assertBusinessSuccess(payload)
    assertBusinessSuccess(result)
    const data = record(result.data)
    const items = entries(data.comments).flatMap((value): DouyinComment[] => {
      const comment = record(value)
      const id = decimal(comment.cid)
      if (!id || id === '0') return []
      return [
        {
          id,
          author: text(record(comment.user).nickname),
          text: text(comment.text),
          publishedAt: date(comment.create_time),
          likes: count(comment.digg_count)
        }
      ]
    })
    return { items, nextCursor: nextCursor(data.cursor, data.has_more, cursor) }
  }
}
