import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export type Operation = 'login' | 'check' | 'publish' | 'review'
export interface SocialRequest {
  operation: Operation
  platform: string
  profile: string
  browser: string
  expected?: string
  job?: {
    video: string
    cover: string | null
    title: string
    body: string
    tid?: string
    copyright?: 1 | 2
    source?: string
  }
}
export interface SocialReply {
  state: 'ready' | 'submitted' | 'failed' | 'unknown'
  message: string
  uid?: string
  name?: string
  workId?: string
  url?: string
}
function field(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max ? value : undefined
}

export function runWorker(
  python: string,
  script: string,
  input: SocialRequest,
  signal: AbortSignal,
  progress: (message: string) => void = () => {}
): Promise<SocialReply> {
  if (signal.aborted) return Promise.resolve({ state: 'failed', message: '工具箱正在退出。' })
  const child = spawn(python, ['-I', '-B', '-u', script], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false
  })
  const lines = createInterface({ input: child.stdout })
  const timeoutMs =
    input.operation === 'publish'
      ? 100 * 60_000
      : input.operation === 'check'
        ? 150_000
        : input.operation === 'login'
          ? 11 * 60_000
          : 31 * 60_000
  return new Promise((resolve) => {
    let began = false
    let answer: SocialReply | undefined
    let finished = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      if (!answer)
        answer = {
          state: began ? 'unknown' : 'failed',
          message: began ? '投稿已发出，请先核对平台作品列表。' : '操作已停止或超时。'
        }
      child.stdin.end()
      killTimer ??= setTimeout(() => child.kill(), 4500)
    }
    const timeout = setTimeout(stop, timeoutMs)
    function finish(): void {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      clearTimeout(killTimer)
      signal.removeEventListener('abort', stop)
      lines.close()
      resolve(
        answer ?? {
          state: began ? 'unknown' : 'failed',
          message: began
            ? '发布窗口中断，请到平台核对本次作品。'
            : '本机投稿组件意外退出，请检查浏览器和安装文件。'
        }
      )
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdin.on('error', () => {})
    child.once('error', finish)
    child.once('close', finish)
    lines.on('line', (line) => {
      if (answer || line.length > 10000) return
      let data
      try {
        data = JSON.parse(line)
      } catch {
        return
      }
      if (!data || typeof data !== 'object') return
      if (data.type === 'progress') {
        const message = field(data.message, 300)
        if (message) progress(message)
        return
      }
      if (data.type === 'begin' && input.operation === 'publish') {
        began = true
        progress('已交给平台投稿，正在等待回执。')
        return
      }
      if (data.type !== 'result') return
      const message = field(data.message, 350) || ''
      if (data.state === 'ready' && input.operation !== 'publish' && field(data.uid, 100))
        answer = { state: 'ready', uid: data.uid, name: field(data.name, 100), message }
      else if (data.state === 'submitted' && input.operation === 'publish' && began)
        answer = {
          state: 'submitted',
          message: message || '平台已受理投稿。',
          workId: field(data.workId, 200),
          url: field(data.url, 1500)
        }
      else
        answer = {
          state: data.state === 'failed' ? 'failed' : 'unknown',
          message: message || '未能核对投稿组件返回的结果。'
        }
      child.stdin.end()
    })
    child.stdin.write(JSON.stringify(input) + '\n')
  })
}
