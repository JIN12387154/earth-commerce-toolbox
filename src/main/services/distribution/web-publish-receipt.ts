import type { WebContents } from 'electron'
import type { DistributionPlatform } from '../../../shared/distribution'
import type { CreatorPublishPage } from './web-publish-page'

type Receipt = { accepted: true; workId?: string } | { accepted: false; code: string }

const publishEndpoints: Record<DistributionPlatform, [RegExp, RegExp]> = {
  douyin: [
    /^creator\.douyin\.com$/,
    /^\/(?:web\/api\/media\/aweme\/create(?:_v2)?|aweme\/v1\/web\/aweme\/post)\/?$/
  ],
  kuaishou: [/^cp\.kuaishou\.com$/, /^\/rest\/cp\/(?:works|photo|video)\/publish\/?$/],
  xiaohongshu: [
    /^(?:edith|creator)\.(?:xiaohongshu|rednote)\.com$/,
    /^\/(?:web_api\/sns\/v2\/note|api\/galaxy\/creator\/note\/publish)\/?$/
  ],
  weixin: [/^channels\.weixin\.qq\.com$/, /\/post\/post_create\/?$/],
  bilibili: [/^member\.bilibili\.com$/, /^\/x\/vu\/web\/add(?:\/v\d+)?\/?$/]
}

function isPublishEndpoint(platform: DistributionPlatform, value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  const [host, path] = publishEndpoints[platform]
  return (
    url.protocol === 'https:' && !url.port && host.test(url.hostname) && path.test(url.pathname)
  )
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export function parseWebVideoReceipt(
  platform: DistributionPlatform,
  body: string
): Receipt | undefined {
  let payload: Record<string, unknown>
  try {
    // Preserve large numeric IDs before JSON turns them into rounded JavaScript numbers.
    payload = record(
      JSON.parse(
        body.replace(
          /("(?:aweme_id|item_id|photoId|photo_id|objectId|aid|work_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,
          '$1"$2"'
        )
      )
    )
  } catch {
    return undefined
  }
  const data = record(payload.data ?? payload.result)
  const response = record(payload.baseResp ?? payload.BaseResponse)
  const code =
    payload.errCode ??
    payload.status_code ??
    payload.code ??
    payload.error_code ??
    payload.err_no ??
    response.errCode ??
    response.Ret ??
    data.status_code
  const id =
    data.aweme_id ??
    data.item_id ??
    data.note_id ??
    data.noteId ??
    data.objectId ??
    data.bvid ??
    data.aid ??
    data.photo_id ??
    data.photoId ??
    payload.aweme_id ??
    payload.item_id ??
    payload.objectId
  const workId =
    typeof id === 'number' && Number.isSafeInteger(id)
      ? String(id)
      : typeof id === 'string'
        ? id
        : ''
  if (code !== undefined && /^-?\d{1,10}$/.test(String(code)) && code !== 0 && code !== '0') {
    // An ID accompanied by a rejection is ambiguous and must not make the job retryable.
    return workId ? undefined : { accepted: false, code: String(code) }
  }
  const positive =
    code === 0 ||
    code === '0' ||
    payload.success === true ||
    (platform === 'kuaishou' && payload.result === 1)
  if (!positive || payload.success === false) return undefined
  return { accepted: true, ...(/^[\w.-]{1,128}$/.test(workId) ? { workId } : {}) }
}

export async function observeWebVideoReceipt(
  contents: WebContents,
  page: CreatorPublishPage
): Promise<{
  start(): void
  seenRequest(): boolean
  result(): Receipt | undefined
  stop(): void
}> {
  let armed = false
  let seen = false
  let receipt: Receipt | undefined
  const requests = new Map<string, boolean>()
  const listener = (_event: unknown, method: string, params: Record<string, unknown>): void => {
    if (!armed || receipt) return
    const id = params.requestId
    if (typeof id !== 'string') return
    if (method === 'Network.requestWillBeSent') {
      const request = record(params.request)
      if (
        request.method === 'POST' &&
        typeof request.url === 'string' &&
        isPublishEndpoint(page.platform, request.url)
      ) {
        requests.set(id, false)
        seen = true
      }
    }
    if (method === 'Network.responseReceived' && requests.has(id)) {
      const response = record(params.response)
      requests.set(
        id,
        typeof response.status === 'number' &&
          response.status >= 200 &&
          response.status < 300 &&
          typeof response.url === 'string' &&
          isPublishEndpoint(page.platform, response.url)
      )
    }
    if (method !== 'Network.loadingFinished') return
    const readable = requests.get(id)
    requests.delete(id)
    if (!readable) return
    void page
      .command<{ body: string; base64Encoded?: boolean }>('Network.getResponseBody', {
        requestId: id
      })
      .then(({ body, base64Encoded }) => {
        if (!armed || receipt || body.length > 384_000) return
        receipt = parseWebVideoReceipt(
          page.platform,
          base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body
        )
      })
      .catch(() => undefined)
  }
  // If the network view is unavailable, the publisher can still verify an explicit confirmation on the page.
  const enabled = await page
    .command('Network.enable', { maxTotalBufferSize: 750_000, maxResourceBufferSize: 384_000 })
    .then(() => true)
    .catch(() => false)
  if (enabled) contents.debugger.on('message', listener)
  return {
    start: () => {
      armed = true
    },
    seenRequest: () => seen,
    result: () => receipt,
    stop: () => {
      armed = false
      if (enabled && !contents.isDestroyed()) contents.debugger.off('message', listener)
    }
  }
}
