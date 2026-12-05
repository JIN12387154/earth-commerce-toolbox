import { randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  aiPlatform,
  uploadLimitMessage,
  type AiAccount,
  type AiCategory,
  type AiFlowRef,
  type CloudPlatform
} from '../../../shared/aitoearn'
import type { WebVideoMaterials, WebVideoPublishResult } from '../distribution/web-publish'

const channels = '/api/v2/channels'
type Row = Record<string, unknown>
const row = (x: unknown): Row => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}) as Row
const rows = (x: unknown): Row[] => (Array.isArray(x) ? x.map(row) : [])
const val = (x: unknown): string =>
  typeof x === 'string' || typeof x === 'number' ? String(x).trim() : ''
const segment = encodeURIComponent
const mediaTypes: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  flv: 'video/x-flv',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
}
export const mediaType = (name: string): string =>
  mediaTypes[extname(name).slice(1).toLowerCase()] || 'application/octet-stream'
export function secureUrl(value: unknown): string {
  const url = new URL(val(value))
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('AiToEarn 返回了无效的资源地址。')
  return url.href
}
class ApiRejection extends Error {}

export class AiCloud {
  constructor(
    private readonly key: string,
    private readonly request: typeof fetch = fetch,
    private readonly duration?: (file: string) => Promise<number>
  ) {}
  private async api(path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    if (!this.key) throw new Error('请先在「AiToEarn 发布设置」保存你的国内站 API Key。')
    const res = await this.request('https://aitoearn.cn' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'X-Api-Key': this.key,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      redirect: 'error'
    })
    const payload = row(await res.json().catch(() => ({})))
    if (!res.ok || payload.code !== 0) {
      const detail =
        val(payload.message).replaceAll(this.key, '***').slice(0, 250) || 'HTTP ' + res.status
      if (
        (res.status >= 400 && res.status < 500 && ![408, 409].includes(res.status)) ||
        (res.ok && typeof payload.code === 'number')
      )
        throw new ApiRejection('AiToEarn：' + detail)
      throw new Error('AiToEarn 暂时无法确认请求结果（' + res.status + '）。')
    }
    return payload.data
  }
  async accounts(signal: AbortSignal): Promise<AiAccount[]> {
    const data = row(await this.api(channels + '/accounts?status=1', signal))
    return rows(data.list).flatMap((a) => {
      const platform =
        a.type === 'KWAI' ? 'kuaishou' : a.type === 'bilibili' ? 'bilibili' : undefined
      return platform && a.status === 1 && val(a.id)
        ? [{ id: val(a.id), name: val(a.nickname) || val(a.uid) || val(a.id), platform }]
        : []
    })
  }
  async verify(account: AiAccount, signal: AbortSignal): Promise<void> {
    if (
      !(await this.accounts(signal)).some(
        (a) => a.id === account.id && a.platform === account.platform
      )
    )
      throw new Error('所选 AiToEarn 账号已失效，请重新授权并选择账号。')
    const data = row(
      await this.api(channels + '/accounts/' + segment(account.id) + '/auth-status', signal)
    )
    if (data.status !== 1) throw new Error('此账号的 AiToEarn 授权已过期。')
  }
  async authorize(platform: CloudPlatform, signal: AbortSignal): Promise<string> {
    return secureUrl(
      row(await this.api(channels + '/accounts/auth/' + aiPlatform[platform], signal)).url
    )
  }
  async categories(account: string, signal: AbortSignal): Promise<AiCategory[]> {
    const data = row(
      await this.api(
        channels + '/accounts/' + segment(account) + '/publish-options/tid/values',
        signal
      )
    )
    function collect(items: unknown, parent: string): AiCategory[] {
      return rows(items).flatMap((item) => {
        if (item.disabled === true) return []
        const name = [parent, val(item.label)].filter(Boolean).join(' / ')
        if (Array.isArray(item.children) && item.children.length)
          return collect(item.children, name)
        return /^[1-9]\d*$/.test(val(item.value)) ? [{ id: val(item.value), name }] : []
      })
    }
    return collect(data.items, '')
  }
  async platformSpec(platform: CloudPlatform, signal: AbortSignal): Promise<Row> {
    const spec = rows(await this.api(channels + '/platforms', signal)).find(
      (p) => p.platform === aiPlatform[platform]
    )
    if (
      !spec ||
      spec.status !== 'available' ||
      row(row(spec.capabilities).publish).supported !== true
    )
      throw new Error('当前 AiToEarn 站点未开放该平台发布。')
    return spec
  }
  async rules(platform: CloudPlatform, signal: AbortSignal) {
    const spec = await this.platformSpec(platform, signal),
      limit = row(spec.mediaRules).maxVideoSize
    return {
      maxVideoBytes: typeof limit === 'number' && limit > 0 ? limit : undefined,
      coverRequired: row(spec.contentLimits).coverRequired === true
    }
  }
  private async upload(path: string, signal: AbortSignal): Promise<{ url: string }> {
    const blob = await openAsBlob(path, { type: mediaType(path) })
    const signed = row(
      await this.api('/api/assets/uploadSign', signal, {
        filename: basename(path),
        size: blob.size,
        type: 'publishMedia'
      })
    )
    if (!val(signed.id)) throw new Error('AiToEarn 未返回素材编号。')
    const put = await this.request(secureUrl(signed.uploadUrl), {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': blob.type },
      signal,
      redirect: 'error'
    })
    if (!put.ok) throw new Error('素材上传失败（HTTP ' + put.status + '）。')
    const confirmed = row(
      await this.api('/api/assets/' + segment(val(signed.id)) + '/confirm', signal, {})
    )
    return { url: secureUrl(confirmed.url) }
  }
  async receipt(
    platform: CloudPlatform,
    ref: AiFlowRef,
    signal: AbortSignal
  ): Promise<WebVideoPublishResult | undefined> {
    const flow = row(await this.api(channels + '/publish/flows/' + segment(ref.flowId), signal))
    if (flow.flowId !== ref.flowId) throw new Error('AiToEarn 返回的流水号不一致。')
    const task = rows(flow.tasks).find(
      (t) =>
        t.accountId === ref.accountId &&
        t.platform === aiPlatform[platform] &&
        (!ref.taskId || t.id === ref.taskId)
    )
    if (!task) return undefined
    if (task.status === 1)
      return {
        state: 'submitted',
        message: 'AiToEarn 已确认该平台投稿成功。',
        workId: val(task.platformWorkId) || undefined,
        url: val(task.workLink) || undefined
      }
    if (task.status === -1 || task.status === 9)
      return {
        state: 'failed',
        message:
          val(task.failReason) ||
          val(task.errorMsg) ||
          (task.status === 9
            ? 'AiToEarn 任务已取消。'
            : 'AiToEarn 返回发布失败，请查看该账号的发布记录。')
      }
    if (task.status === 5 || task.status === 8)
      return { state: 'unknown', message: '请在 AiToEarn 发布记录中核对已创建的任务，再查询回执。' }
    return undefined
  }
  async publish(
    platform: CloudPlatform,
    account: AiAccount,
    materials: WebVideoMaterials,
    signal: AbortSignal,
    progress: (message: string, ref?: AiFlowRef) => void
  ): Promise<WebVideoPublishResult> {
    const {
      job,
      mediaPaths: [video],
      coverPath
    } = materials
    let dispatched = false
    let accepted = false
    try {
      const spec = await this.platformSpec(platform, signal)
      const rules = row(spec.mediaRules)
      const size = (await stat(video)).size
      const limit = rules.maxVideoSize
      if (typeof limit === 'number' && limit > 0 && size > limit)
        throw new Error(uploadLimitMessage(size, limit))
      const ext = extname(video).slice(1).toLowerCase()
      if (
        Array.isArray(rules.videoFormats) &&
        rules.videoFormats.length &&
        !rules.videoFormats.includes(ext)
      )
        throw new Error('该平台支持的视频格式：' + rules.videoFormats.join('、'))
      if (
        coverPath &&
        typeof rules.maxImageSize === 'number' &&
        (await stat(coverPath)).size > rules.maxImageSize
      )
        throw new Error('所选封面超出该平台的大小限制。')
      const limits = row(spec.contentLimits)
      if (limits.coverRequired === true && !coverPath) throw new Error('此平台要求提供视频封面。')
      if (
        coverPath &&
        Array.isArray(rules.imageFormats) &&
        rules.imageFormats.length &&
        !rules.imageFormats.includes(extname(coverPath).slice(1).toLowerCase())
      )
        throw new Error('此平台支持的封面格式：' + rules.imageFormats.join('、'))
      if (
        this.duration &&
        typeof rules.maxVideoDuration === 'number' &&
        rules.maxVideoDuration > 0 &&
        (await this.duration(video)) > rules.maxVideoDuration
      )
        throw new Error('成片超过此通道的 ' + rules.maxVideoDuration + ' 秒时长上限。')
      if (
        typeof limits.maxTotalTextLength === 'number' &&
        [...(job.title + job.body)].length > limits.maxTotalTextLength
      )
        throw new Error('标题和正文超出该平台总字数限制。')
      for (const [value, maximum, label] of [
        [job.title, limits.maxTitleLength, '标题'],
        [job.body, limits.maxBodyLength, '正文']
      ] as const) {
        if (typeof maximum === 'number' && [...value].length > maximum)
          throw new Error(label + '超过该平台的 ' + maximum + ' 字限制。')
      }
      await this.verify(account, signal)
      let option: { tid: number; copyright: 1 | 2; source?: string } | undefined
      if (platform === 'bilibili') {
        const options = await this.categories(account.id, signal)
        const choice = options.filter(
          (c) =>
            c.id === job.bilibiliCategory ||
            c.name === job.bilibiliCategory ||
            c.name.split(' / ').at(-1) === job.bilibiliCategory
        )
        if (choice.length !== 1) throw new Error('请到 B 站「设置」选择该账号的投稿分区。')
        if (job.bilibiliCopyright === 2 && !job.bilibiliSource?.trim())
          throw new Error('请在 B 站设置填写转载来源。')
        option = {
          tid: Number(choice[0].id),
          copyright: job.bilibiliCopyright === 2 ? 2 : 1,
          ...(job.bilibiliCopyright === 2 ? { source: job.bilibiliSource } : {})
        }
      }
      progress('正在上传视频到 AiToEarn 素材空间。')
      const media = await this.upload(video, signal)
      const cover = coverPath ? await this.upload(coverPath, signal) : undefined
      const ref: AiFlowRef = { flowId: randomUUID(), accountId: account.id }
      progress('已上传素材，正在向 AiToEarn 提交发布任务。', ref)
      dispatched = true
      const created = row(
        await this.api(channels + '/publish/flows', signal, {
          flowId: ref.flowId,
          content: {
            title: job.title,
            body: job.body,
            media: [media],
            ...(cover ? { cover } : {})
          },
          items: [
            { platform: aiPlatform[platform], accountId: account.id, ...(option ? { option } : {}) }
          ]
        })
      )
      accepted = true
      if (!val(created.flowId)) throw new Error('AiToEarn 未返回发布流水号。')
      ref.flowId = val(created.flowId)
      const task = rows(created.tasks).find(
        (t) => t.platform === aiPlatform[platform] && t.accountId === account.id
      )
      if (val(task?.id)) ref.taskId = val(task?.id)
      progress('AiToEarn 已创建任务，正在等待平台回执。', ref)
      const until = Date.now() + 15 * 60_000
      do {
        const result = await this.receipt(platform, ref, signal)
        if (result) return result
        await delay(5000, undefined, { signal })
      } while (Date.now() < until)
      return {
        state: 'unknown',
        message: 'AiToEarn 仍在处理。请点「查询回执」，可继续查询原任务。'
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : '请求失败'
      const uncertain = dispatched && (accepted || !(error instanceof ApiRejection))
      return {
        state: uncertain ? 'unknown' : 'failed',
        message: uncertain ? '请先查询原任务回执。' + reason : reason
      }
    }
  }
}
