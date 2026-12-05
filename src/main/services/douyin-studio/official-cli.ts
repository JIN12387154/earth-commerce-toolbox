import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { douyinPublishLimitation, type DouyinPublishCapability } from '../../../shared/douyin-studio'

type JsonObject = Record<string, unknown>
const execute = promisify(execFile)

export function record(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as JsonObject
}

export function entries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function date(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const numeric = typeof value === 'number' || /^\d+$/.test(value) ? Number(value) : NaN
  if (numeric === 0 || value === '') return null
  const time = Number.isFinite(numeric)
    ? new Date(numeric < 100_000_000_000 ? numeric * 1000 : numeric)
    : new Date(value)
  return Number.isFinite(time.getTime()) ? time.toISOString() : null
}

export function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function decimal(value: unknown): string {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) return ''
  const token = typeof value === 'number' ? String(value) : text(value)
  return /^(0|[1-9]\d{0,18})$/.test(token) && BigInt(token) <= 9223372036854775807n ? token : ''
}

export function parseOfficialJson(output: string): JsonObject {
  // V8 supplies the exact source token for each primitive to the reviver.
  const reviver = (_key: string, value: unknown, context?: { source: string }): unknown => {
    if (typeof value !== 'number' || Number.isSafeInteger(value) || !Number.isInteger(value))
      return value
    const token = context?.source
    return token && /^-?\d+$/.test(token) ? token : null
  }
  return record(JSON.parse(output.replace(/^\uFEFF/, ''), reviver))
}

export class OfficialCliError extends Error {
  constructor(
    message: string,
    readonly definitiveFailure: boolean
  ) {
    super(message)
  }
}

export class OfficialCliUnknownCommandError extends OfficialCliError {}

export function officialCliPath(): string | null {
  const root = process.env.LOCALAPPDATA
  if (process.platform !== 'win32' || !root || !isAbsolute(root)) return null
  return join(root, 'douyin-open-cli', 'bin', 'douyin-open-cli.exe')
}

export function cliInstalled(): boolean {
  const path = officialCliPath()
  return !!path && existsSync(path)
}

export function parseVideoPublishHelp(versionOutput: string, help: string): DouyinPublishCapability {
  const version = /^douyin-open-cli version ([0-9]+(?:\.[0-9]+){2}(?:[-+][\w.+-]+)?)$/.exec(
    versionOutput.trim()
  )?.[1]
  const heading = /^Available Commands:[ \t]*\r?\n/m.exec(help)
  if (!version || !heading) return { state: 'unverified', version }
  const [commandList] = help.slice(heading.index + heading[0].length).split(/\r?\n[ \t]*\r?\n/, 1)
  const names = commandList.split(/\r?\n/).map((line) => /^[ \t]+(\S+)[ \t]+/.exec(line)?.[1])
  return {
    state: names.includes('upload') && names.includes('publish') ? 'available' : 'unsupported',
    version
  }
}

export async function cliVideoPublishCapability(): Promise<DouyinPublishCapability> {
  const path = officialCliPath()
  if (!path || !existsSync(path)) return { state: 'not-installed' }
  const options = { windowsHide: true, timeout: 5_000, maxBuffer: 16_384, encoding: 'utf8' as const }
  try {
    const [version, help] = await Promise.all([
      execute(path, ['--version'], options),
      execute(path, ['video', '--help'], options)
    ])
    return parseVideoPublishHelp(version.stdout, help.stdout)
  } catch {
    return { state: 'unverified' }
  }
}

export async function assertCliVideoPublishAvailable(): Promise<void> {
  const limitation = douyinPublishLimitation(await cliVideoPublishCapability())
  if (limitation) throw new OfficialCliError(`${limitation} 请在抖音创作台网页上传并发布。`, true)
}

export const verifiedScopedCliVersions = ['1.0.6', '1.0.12'] as const

export function isVerifiedScopedCliVersion(output: string): boolean {
  return verifiedScopedCliVersions.some(
    (version) => output.trimEnd() === `douyin-open-cli version ${version}`
  )
}

const authMessages: Record<string, string> = {
  AUTH_REQUIRED: '请先扫码授权抖音官方 CLI。',
  AUTH_NOT_LOGGED_IN: '请先扫码授权抖音官方 CLI。',
  AUTH_SCOPE_MISSING: '抖音授权范围不足，请重新扫码授权。',
  AUTH_REAUTHORIZATION_REQUIRED: '抖音授权已失效，请重新扫码授权。',
  AUTH_REFRESH_FAILED: '抖音授权未能续期，请检查网络及授权状态。',
  AUTH_DEVICE_UNAVAILABLE: '抖音设备校验未完成，请检查网络后重试。',
  AUTH_PENDING_EXPIRED: '二维码已过期，请重新获取。',
  AUTH_LOGIN_EXPIRED: '二维码已过期，请重新获取。'
}

function envelopeError(response: JsonObject): OfficialCliError {
  const fault = record(response.error)
  const payload = record(response.data)
  const inner = record(payload.data)
  const code = text(fault.code)
  const logId = text(payload.log_id) || text(payload.logid) || text(inner.log_id)
  const reference = /^[a-zA-Z0-9_-]{1,80}$/.test(logId) ? `（日志号 ${logId}）` : ''
  const wrapped = entries(payload.http_responses).flatMap((value) => {
    const responseBody = record(record(value).body)
    const status = record(responseBody.extra)
    return [responseBody, record(responseBody.data), status]
  })
  const bodies = [payload, inner, record(payload.result), record(payload.extra), ...wrapped]
  if (
    bodies.some((item) => item.submitted === true || item.item_id || item.aweme_id || item.work_id)
  )
    return new OfficialCliError(`抖音官方 CLI 返回了不一致的投稿结果${reference}。`, false)
  if (Object.hasOwn(authMessages, code))
    return new OfficialCliError(authMessages[code] + reference, true)
  try {
    for (const item of bodies) assertBusinessSuccess(item)
  } catch (error) {
    if (error instanceof OfficialCliError) return error
  }
  const safeCode = /^[A-Z][A-Z0-9_]{1,60}$/.test(code) ? `（${code}）` : ''
  const message = `抖音官方 CLI 请求未完成${safeCode}${reference}。`
  if (code === 'INVALID_ARGUMENT' && text(fault.message).startsWith('unknown command ')) {
    return new OfficialCliUnknownCommandError(message, false)
  }
  return new OfficialCliError(message, false)
}

const definitiveBusinessRejections = new Set([
  '2100005', // Invalid request parameters.
  '2114005',
  '2114007', // Publication blocked or daily quota reached.
  '2190005',
  '2190006',
  '2190007' // File too large, too long, or invalid media ID.
])

export function assertBusinessSuccess(payload: JsonObject): void {
  const code = payload.err_no ?? payload.error_code
  if (code === undefined || code === 0 || code === '0') return
  const safeCode = /^-?\d{1,10}$/.test(String(code)) ? `（错误码 ${code}）` : ''
  const logId = text(payload.log_id) || text(payload.logid)
  const reference = /^[a-zA-Z0-9_-]{1,80}$/.test(logId) ? `（日志号 ${logId}）` : ''
  throw new OfficialCliError(
    `抖音接口未完成请求${safeCode}${reference}。`,
    definitiveBusinessRejections.has(String(code))
  )
}

export type OfficialCommand = (
  args: readonly string[],
  options?: { input?: string; timeoutMs?: number }
) => Promise<JsonObject>

export function makeOfficialCommand(
  env?: NodeJS.ProcessEnv,
  signal?: AbortSignal,
  cwd?: string
): OfficialCommand {
  return (args, options = {}) => {
    const executable = officialCliPath()
    if (!executable || !existsSync(executable))
      return Promise.reject(new OfficialCliError('本机没有安装抖音官方 CLI。', true))

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new OfficialCliError('工具箱正在关闭，未开始抖音官方 CLI 请求。', true))
        return
      }
      const child = spawn(executable, [...args, '--output', 'json'], {
        env,
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      const chunks: Buffer[] = []
      let bytes = 0
      let stopReason: OfficialCliError | undefined
      const stop = (message: string): void => {
        if (stopReason) return
        stopReason = new OfficialCliError(message, false)
        clearTimeout(timer)
        try {
          child.kill()
        } catch {
          // The child can exit between output delivery and cancellation.
        }
      }
      const abort = (): void => stop('工具箱正在关闭，抖音官方 CLI 请求已中断。')
      const timer = setTimeout(
        () => stop('等待抖音官方 CLI 返回超时。'),
        options.timeoutMs ?? 30_000
      )
      signal?.addEventListener('abort', abort, { once: true })
      const read =
        (save: boolean) =>
        (chunk: Buffer): void => {
          bytes += chunk.length
          if (bytes > 4 * 1024 * 1024) {
            if (!stopReason) stop('抖音官方 CLI 的输出超出大小限制。')
            return
          }
          if (save) chunks.push(chunk)
        }
      child.stdout.on('data', read(true))
      child.stderr.on('data', read(false))
      child.stdin.on('error', () => undefined)
      child.stdin.end(options.input)
      child.once('error', () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (!child.pid) reject(new OfficialCliError('抖音官方 CLI 未能启动。', true))
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (stopReason) return reject(stopReason)
        try {
          const response = parseOfficialJson(Buffer.concat(chunks).toString('utf8'))
          if (response.ok === false) return reject(envelopeError(response))
          if (code !== 0 || response.ok !== true) throw new Error('Invalid CLI envelope')
          resolve(record(response.data))
        } catch {
          reject(new OfficialCliError('抖音官方 CLI 返回了无法核对的结果。', false))
        }
      })
    })
  }
}

export const command: OfficialCommand = makeOfficialCommand()
