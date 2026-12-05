import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  rmdir,
  stat
} from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import type {
  DouyinAccount,
  DouyinClip,
  DouyinPublishPreview,
  DouyinPublishResult
} from '../../../shared/douyin-studio'
import {
  assertBusinessSuccess,
  decimal,
  entries,
  OfficialCliError,
  record,
  text,
  type OfficialCommand
} from './official-cli'
import { douyinUrl, workUrl } from './read'

export const videoExtensions = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpeg', 'mpg']
const ticketLifetimeMs = 10 * 60_000
const clipLifetimeMs = 2 * 60 * 60_000
const maxEntries = 24

interface ClipEntry {
  path: string
  version: string
  expires: number
  view: DouyinClip
}

interface Ticket {
  preview: DouyinPublishPreview
  clip: ClipEntry
  accountKey: string
  sha256: string
  expires: number
  job: string
  attempt: number
}

interface Options {
  run: OfficialCommand
  assertAvailable: () => Promise<void>
  account: (withLabel?: boolean) => Promise<DouyinAccount>
  journalDir: () => string
  tempDir: () => string | Promise<string>
  media: (path: string) => Promise<Pick<DouyinClip, 'durationSeconds' | 'thumbnail'>>
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function fileVersion(path: string): Promise<{ version: string; bytes: number }> {
  const data = await stat(path, { bigint: true })
  if (!data.isFile() || data.size <= 0n || data.size > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('请选择有效的本地视频文件。')
  return {
    version: [data.dev, data.ino, data.size, data.mtimeNs, data.ctimeNs].join(':'),
    bytes: Number(data.size)
  }
}

async function unchangedFile(clip: ClipEntry): Promise<boolean> {
  const version = await fileVersion(clip.path).catch(() => null)
  return version?.version === clip.version
}

function keepRecent<T extends { expires: number }>(map: Map<string, T>): void {
  const now = Date.now()
  for (const [key, item] of map) if (item.expires <= now) map.delete(key)
  if (map.size >= maxEntries) {
    const oldest = map.keys().next()
    if (!oldest.done) map.delete(oldest.value)
  }
}

function errorCode(error: unknown): unknown {
  return record(error).code
}

async function writeDurable(path: string, content: object): Promise<void> {
  const file = await open(path, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(content), 'utf8')
    await file.sync()
  } finally {
    await file.close()
  }
}

function failed(message: string): DouyinPublishResult {
  return { state: 'failed', message }
}

const priorUnknown = '该账号已有这份视频的投稿记录，结果待核对。请先到抖音作品列表确认。'

function journalPath(job: string, attempt: number): string {
  return attempt === 0 ? job : `${job}.attempt-${attempt}`
}

async function existingJob(
  job: string
): Promise<{ attempt: number; blocked?: DouyinPublishResult }> {
  for (let attempt = 0; ; attempt++) {
    const base = journalPath(job, attempt)
    try {
      await stat(base + '.started')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { attempt }
      throw error
    }
    try {
      const saved = record(JSON.parse(await readFile(base + '.result', 'utf8')))
      if (saved.state === 'failed' && saved.retryable === true) continue
      if (saved.state === 'submitted') {
        return {
          attempt,
          blocked: failed('该账号已提交过这份视频。可到抖音作品列表核对状态。')
        }
      }
    } catch {
      // An interrupted journal write or process exit leaves the attempt reserved.
    }
    return { attempt, blocked: { state: 'unknown', message: priorUnknown } }
  }
}

function exactWorkId(value: unknown): string {
  const number = decimal(value)
  if (number) return number === '0' ? '' : number
  return /^[@A-Za-z][@A-Za-z0-9_+=./%-]{0,510}$/.test(text(value)) ? text(value) : ''
}

function responseBodies(payload: Record<string, unknown>): Record<string, unknown>[] {
  const data = record(payload.data)
  const result = record(payload.result)
  const bodies = [payload, data, result, record(data.data), record(result.data)]
  for (const value of entries(payload.http_responses)) {
    const response = record(value)
    const body = record(response.body)
    bodies.push(body, record(body.data))
  }
  return bodies
}

export function uploadedMedia(payload: Record<string, unknown>): string {
  let videoId = ''
  for (const body of responseBodies(payload)) {
    assertBusinessSuccess(body)
    videoId ||=
      text(body.video_id) || text(record(body.video).video_id) || text(record(body.upload).video_id)
  }
  return videoId.length <= 4096 ? videoId : ''
}

export function publishedWork(payload: Record<string, unknown>): DouyinPublishResult {
  let workId = ''
  let url = ''
  let confirmed = false
  let rejected = false
  const bodies = responseBodies(payload)
  for (const body of bodies) {
    const published = record(body.publish)
    const item = record(body.item)
    const id = body.item_id ?? body.aweme_id ?? body.work_id ?? published.item_id ?? item.item_id
    workId ||= exactWorkId(id)
    url ||= douyinUrl(body.share_url) || douyinUrl(body.url) || douyinUrl(item.share_url)
    confirmed ||= body.submitted === true
    rejected ||= body.dry_run === true || body.submitted === false
  }
  try {
    for (const body of bodies) assertBusinessSuccess(body)
  } catch (error) {
    if (!workId && !confirmed && !url) throw error
    return { state: 'unknown', message: '抖音返回了不一致的投稿结果，请先到作品列表确认。' }
  }
  if (rejected || (!workId && !confirmed && !url))
    return { state: 'unknown', message: '抖音未返回可核实的投稿结果，请先到作品列表确认。' }
  const numericId = decimal(workId)
  if (!url && numericId && numericId !== '0') url = workUrl(numericId)
  return {
    state: 'submitted',
    message: '投稿已提交，请在抖音作品列表核对审核及可见状态。',
    ...(workId ? { workId } : {}),
    ...(url ? { url } : {})
  }
}

export class DouyinPublisher {
  private readonly clips = new Map<string, ClipEntry>()
  private readonly tickets = new Map<string, Ticket>()

  constructor(private readonly options: Options) {}

  async clip(input: string): Promise<DouyinClip> {
    if (!isAbsolute(input) || input.startsWith('\\\\')) throw new Error('请选择本机视频文件。')
    const path = await realpath(input).catch(() => '')
    if (
      !path ||
      path.startsWith('\\\\') ||
      !videoExtensions.includes(extname(path).slice(1).toLowerCase())
    )
      throw new Error('请选择受支持的本机视频文件。')
    const info = await fileVersion(path).catch(() => null)
    if (!info) throw new Error('视频文件无法读取，请重新选择。')
    const media = await this.options.media(path)
    const fileKey = randomUUID()
    const view = { fileKey, fileName: basename(path), bytes: info.bytes, ...media }
    const clip = { path, version: info.version, expires: Date.now() + clipLifetimeMs, view }
    if (!(await unchangedFile(clip))) throw new Error('视频文件发生变化，请重新选择。')
    keepRecent(this.clips)
    this.clips.set(fileKey, clip)
    return view
  }

  async preview(input: unknown): Promise<DouyinPublishPreview> {
    await this.options.assertAvailable()
    const draft = record(input)
    const title = text(draft.title)
    const visibility = draft.visibility
    const clip = this.clips.get(text(draft.fileKey))
    if (!clip || clip.expires <= Date.now()) throw new Error('选中的视频已失效，请重新选择。')
    if (!title.trim() || [...title].length > 1000 || title.includes('\0'))
      throw new Error('请输入 1–1000 个字符的投稿标题。')
    if (visibility !== 0 && visibility !== 1 && visibility !== 2)
      throw new Error('投稿可见范围无效。')

    const account = await this.options.account()
    if (!account.loggedIn || !account.accountKey) throw new Error('请先扫码授权抖音官方 CLI。')
    if (!account.label) throw new Error('暂时无法核对抖音账号昵称，请稍后重新预览。')
    if (!(await unchangedFile(clip))) throw new Error('视频文件已变动或移动，请重新选择并预览。')
    const sha256 = await hashFile(clip.path).catch(() => '')
    if (!sha256) throw new Error('未能核对视频内容，请重新选择。')
    if (!(await unchangedFile(clip))) throw new Error('视频文件已变动或移动，请重新选择并预览。')
    const job = digest(account.accountKey + ':' + sha256)
    const previous = await existingJob(join(this.options.journalDir(), job)).catch(() => {
      throw new Error('本机投稿记录暂时无法读取，无法完成排重核对。')
    })
    if (previous.blocked) throw new Error(previous.blocked.message)

    const preview: DouyinPublishPreview = {
      ticket: randomUUID(),
      account: account.label,
      file: clip.view,
      title,
      visibility
    }
    keepRecent(this.tickets)
    this.tickets.set(preview.ticket, {
      preview,
      clip,
      sha256,
      job,
      attempt: previous.attempt,
      accountKey: account.accountKey,
      expires: Date.now() + ticketLifetimeMs
    })
    return preview
  }

  async submit(input: unknown): Promise<DouyinPublishResult> {
    const key = text(input)
    const ticket = this.tickets.get(key)
    this.tickets.delete(key)
    if (!ticket || ticket.expires <= Date.now()) return failed('确认已过期或已使用，请重新预览。')
    const directory = this.options.journalDir()
    const job = join(directory, ticket.job)
    const base = journalPath(job, ticket.attempt)
    let stageDirectory: string | undefined
    let stagedFile: string | undefined
    let phase: 'preflight' | 'upload' | 'uploaded' | 'publish' = 'preflight'
    let result: DouyinPublishResult | undefined
    let retryable = false
    try {
      await this.options.assertAvailable()
      const prior = await existingJob(job)
      if (prior.blocked) return prior.blocked
      if (prior.attempt !== ticket.attempt) return failed('上一次处理已结束，请重新预览并确认。')
      if (!(await unchangedFile(ticket.clip)))
        return failed('视频文件已变动或移动，请重新选择并预览。')
      stageDirectory = await mkdtemp(join(await this.options.tempDir(), 'earth-douyin-'))
      stagedFile = join(stageDirectory, 'clip' + extname(ticket.clip.path).toLowerCase())
      await copyFile(ticket.clip.path, stagedFile)
      if ((await hashFile(stagedFile)) !== ticket.sha256)
        return failed('视频内容已变动，请重新选择并预览。')
      if (!(await unchangedFile(ticket.clip)))
        return failed('视频文件在准备投稿时发生变化，请重新选择并预览。')
      if ((await this.options.account(false)).accountKey !== ticket.accountKey)
        return failed('当前抖音授权账号已变更，请重新预览。')
      await mkdir(directory, { recursive: true })
      try {
        await writeDurable(base + '.started', { createdAt: new Date().toISOString() })
      } catch (error) {
        if (errorCode(error) === 'EEXIST') {
          const concurrent = await existingJob(job)
          return concurrent.blocked ?? failed('上一次处理已结束，请重新预览并确认。')
        }
        throw error
      }

      phase = 'upload'
      const upload = await this.options.run(
        ['video', 'upload', '--file', stagedFile, '--yes', '--retries', '0'],
        { timeoutMs: 15 * 60_000 }
      )
      const videoId = uploadedMedia(upload)
      if (!videoId) throw new OfficialCliError('抖音未返回可核实的上传媒体 ID。', false)
      phase = 'uploaded'
      await writeDurable(base + '.uploaded', { videoId })
      if ((await this.options.account(false)).accountKey !== ticket.accountKey) {
        retryable = true
        result = failed('视频上传后授权账号已变更，投稿步骤未执行。请切回原账号并重新预览。')
      } else {
        await writeDurable(base + '.publishing', { createdAt: new Date().toISOString() })
        phase = 'publish'
        const posted = await this.options.run(['video', 'publish', '--data', '-', '--yes'], {
          input: JSON.stringify({
            video_id: videoId,
            text: ticket.preview.title,
            private_status: ticket.preview.visibility,
            publish_way: 0
          }),
          timeoutMs: 120_000
        })
        result = publishedWork(posted)
      }
    } catch (error) {
      const diagnostic = error instanceof OfficialCliError ? error.message : ''
      const definite = error instanceof OfficialCliError && error.definitiveFailure
      if (phase === 'preflight')
        return failed(diagnostic || '投稿前核对失败，请重新确认本地文件和抖音授权。')
      retryable = phase === 'uploaded' || definite
      if (phase === 'uploaded')
        result = failed('视频已上传，投稿步骤未执行。请核对授权后重新预览。')
      else if (definite)
        result = failed(
          `${phase === 'upload' ? '上传失败。' : '视频已上传，投稿失败。'}${diagnostic}`
        )
      else
        result = {
          state: 'unknown',
          message: `${phase === 'upload' ? '上传结果待核对，投稿步骤未执行。' : '投稿结果待核对。'}${diagnostic}请先到抖音作品列表确认。`
        }
    } finally {
      if (result)
        await writeDurable(base + '.result', { ...result, retryable }).catch(() => undefined)
      if (stagedFile) await rm(stagedFile, { force: true }).catch(() => undefined)
      if (stageDirectory) await rmdir(stageDirectory).catch(() => undefined)
    }
    return result
  }
}
