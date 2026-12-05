import { randomBytes, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { WebSocket, WebSocketServer } from 'ws'
import { aiOrigin, aiPlatform } from '../../../shared/aitoearn'
import type { DistributionPlatform, WebVideoCreatorStatus } from '../../../shared/distribution'
import type { WebVideoMaterials, WebVideoPublishResult } from '../distribution/web-publish'
import { mediaType } from './cloud'

interface Reply {
  state?: string
  message?: string
  uid?: string
  name?: string
  workId?: string
  url?: string
}
interface Client {
  brand: string
  token: string
  socket?: WebSocket
  available: boolean
  hint: string
  checked: Map<string, string>
}
interface Task {
  client: Client
  files?: { video: string; cover?: string }
  started: boolean
  finish(value: Reply): void
  progress?: (message: string) => void
}
const emptyHint = '请打开「AiToEarn 发布设置」，连接已授权的 Chrome，并保持连接页打开。'

export class AiBrowser {
  private readonly server = createServer((req, res) => {
    void this.http(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(404)
      res.end()
    })
  })
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  private readonly clients = new Map<string, Client>()
  private readonly tasks = new Map<string, Task>()
  private listening?: Promise<void>
  private readonly origin: URL
  constructor(
    private readonly assets: string,
    origin = aiOrigin
  ) {
    this.origin = new URL(origin)
    this.server.on('upgrade', (req, socket, head) => {
      if (
        req.headers.host !== this.origin.host ||
        req.headers.origin !== this.origin.origin ||
        req.url !== '/connection'
      ) {
        socket.destroy()
        return
      }
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.attach(ws))
    })
  }
  private listen(): Promise<void> {
    if (!this.listening)
      this.listening = new Promise<void>((resolve, reject) => {
        const fail = (): void => {
          this.listening = undefined
          reject(new Error('AiToEarn 本机连接端口被占用，请关闭重复打开的工具箱。'))
        }
        this.server.once('error', fail)
        this.server.listen(Number(this.origin.port), '127.0.0.1', () => {
          this.server.off('error', fail)
          const address = this.server.address()
          if (address && typeof address !== 'string') this.origin.port = String(address.port)
          resolve()
        })
      })
    return this.listening
  }
  async connectionUrl(brand: string): Promise<string> {
    await this.listen()
    if ([...this.tasks.values()].some((t) => t.client.brand === brand))
      throw new Error('请等当前账号检查或投稿完成后再连接。')
    const previous = this.clients.get(brand)
    previous?.socket?.close()
    const client: Client = {
      brand,
      token: randomBytes(32).toString('hex'),
      checked: new Map(),
      available: false,
      hint: emptyHint
    }
    this.clients.set(brand, client)
    return this.origin.origin + '/#' + client.token
  }
  connected(brand: string): boolean {
    return this.clients.get(brand)?.available === true
  }
  private attach(ws: WebSocket): void {
    let client: Client | undefined
    const timer = setTimeout(() => ws.close(), 5000)
    ws.on('error', () => ws.terminate())
    ws.on('message', (raw) => {
      let data
      try {
        data = JSON.parse(raw.toString())
      } catch {
        ws.close()
        return
      }
      if (!data || typeof data !== 'object') return ws.close()
      if (!client) {
        if (data.type !== 'hello') return ws.close()
        client = [...this.clients.values()].find((c) => c.token === data.token)
        if (!client || (client.socket && client.socket.readyState === WebSocket.OPEN))
          return ws.close()
        clearTimeout(timer)
        client.socket = ws
        ws.send(JSON.stringify({ type: 'welcome' }))
        return
      }
      if (data.type === 'status') {
        client.available = data.available === true
        client.hint = String(data.message || emptyHint).slice(0, 250)
        return
      }
      const task = this.tasks.get(data.id)
      if (!task || task.client !== client) return
      if (data.type === 'progress') task.progress?.(String(data.message || '').slice(0, 300))
      if (data.type === 'begin' && task.files && !task.started) {
        task.started = true
        ws.send(JSON.stringify({ type: 'proceed', id: data.id }))
      }
      if (data.type === 'result')
        task.finish({
          state: task.files && !task.started && data.state === 'submitted' ? 'unknown' : data.state,
          message: typeof data.message === 'string' ? data.message.slice(0, 350) : undefined,
          uid: typeof data.uid === 'string' ? data.uid.slice(0, 200) : undefined,
          name: typeof data.name === 'string' ? data.name.slice(0, 120) : undefined,
          workId: typeof data.workId === 'string' ? data.workId.slice(0, 250) : undefined,
          url: typeof data.url === 'string' ? data.url.slice(0, 2000) : undefined
        })
    })
    ws.on('close', () => {
      clearTimeout(timer)
      if (!client || client.socket !== ws) return
      client.socket = undefined
      client.available = false
      client.hint = emptyHint
      client.checked.clear()
      for (const task of this.tasks.values())
        if (task.client === client)
          task.finish({
            state: task.started ? 'unknown' : 'failed',
            message: 'Chrome 连接中断。' + (task.started ? '请先核对平台作品列表。' : '')
          })
    })
  }
  private async http(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (
      req.method !== 'GET' ||
      req.headers.host !== this.origin.host ||
      (req.headers.origin && req.headers.origin !== this.origin.origin)
    ) {
      res.writeHead(403).end()
      return
    }
    const path = req.url || '/'
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self' chrome-extension://hnmocdhmnfgcjnedmdgfefcobideaeja; style-src 'self'; connect-src 'self' ws://" +
        this.origin.host +
        "; frame-ancestors 'none'; base-uri 'none'"
    )
    const asset =
      path === '/'
        ? ['index.html', 'text/html; charset=utf-8']
        : path === '/client.js'
          ? ['client.js', 'application/javascript; charset=utf-8']
          : path === '/style.css'
            ? ['style.css', 'text/css; charset=utf-8']
            : null
    if (asset) {
      const file = await readFile(join(this.assets, asset[0]))
      res.writeHead(200, { 'Content-Type': asset[1] }).end(file)
      return
    }
    const match = /^\/material\/([a-f0-9-]{36})\/(video|cover)$/.exec(path)
    const task = match && this.tasks.get(match[1])
    if (!task || req.headers.authorization !== 'Bearer ' + task.client.token) {
      res.writeHead(404).end()
      return
    }
    const file = task.files?.[match![2] === 'video' ? 'video' : 'cover']
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': mediaType(file),
      'Content-Length': (await stat(file)).size
    })
    await pipeline(createReadStream(file), res)
  }
  private call(
    client: Client,
    payload: Record<string, unknown>,
    signal: AbortSignal,
    material?: WebVideoMaterials,
    progress?: (message: string) => void
  ): Promise<Reply> {
    const ws = client.socket
    if (!ws || !client.available || ws.readyState !== WebSocket.OPEN)
      return Promise.resolve({ state: 'failed', message: client.hint })
    if (signal.aborted) return Promise.resolve({ state: 'failed', message: '操作已停止。' })
    const id = randomUUID()
    return new Promise((resolve) => {
      const task: Task = {
        client,
        started: false,
        progress,
        files: material
          ? { video: material.mediaPaths[0], cover: material.coverPath || undefined }
          : undefined,
        finish: (reply) => {
          this.tasks.delete(id)
          clearTimeout(timer)
          signal.removeEventListener('abort', stop)
          resolve(reply)
        }
      }
      const stop = (): void => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'cancel', id }))
        task.finish({
          state: task.started ? 'unknown' : 'failed',
          message: task.started
            ? 'AiToEarn 尚无最终回执，请核对作品列表。'
            : 'AiToEarn 连接超时或已停止。'
        })
      }
      const timer = setTimeout(stop, material ? 90 * 60_000 : 30_000)
      this.tasks.set(id, task)
      signal.addEventListener('abort', stop, { once: true })
      ws.send(
        JSON.stringify({
          id,
          ...payload,
          ...(material
            ? {
                videoName: basename(material.mediaPaths[0]),
                coverName: material.coverPath ? basename(material.coverPath) : ''
              }
            : {})
        }),
        (error) => {
          if (error && this.tasks.has(id)) stop()
        }
      )
    })
  }
  async check(
    brand: string,
    platform: DistributionPlatform,
    signal: AbortSignal
  ): Promise<WebVideoCreatorStatus> {
    const client = this.clients.get(brand)
    if (!client) return { ready: false, message: emptyHint }
    const result = await this.call(
      client,
      { type: 'check', platform: aiPlatform[platform] },
      signal
    )
    if (result.state !== 'ready' || !result.uid) {
      client.checked.delete(platform)
      return { ready: false, message: result.message || '请检查 Chrome 中的平台账号。' }
    }
    client.checked.set(platform, result.uid)
    return {
      ready: true,
      verifiedAccountId: result.uid,
      message: 'AiToEarn 已连接账号 ' + (result.name || result.uid)
    }
  }
  async publish(
    brand: string,
    expectedAccountId: string,
    materials: WebVideoMaterials,
    signal: AbortSignal,
    progress: (message: string) => void
  ): Promise<WebVideoPublishResult> {
    const { job } = materials
    const client = this.clients.get(brand),
      uid = client?.checked.get(job.platform)
    if (!client || !uid || uid !== expectedAccountId)
      return { state: 'failed', message: '请点「检查平台登录」，核对 AiToEarn 当前使用的账号。' }
    const result = await this.call(
      client,
      {
        type: 'publish',
        platform: aiPlatform[job.platform],
        expectedUid: uid,
        title: job.title,
        desc: job.body
      },
      signal,
      materials,
      progress
    )
    if (result.state === 'submitted' && (result.workId || result.url))
      return {
        state: 'submitted',
        message: 'AiToEarn 插件已返回平台作品回执。',
        workId: result.workId,
        url: result.url
      }
    return {
      state: result.state === 'failed' ? 'failed' : 'unknown',
      message: result.message || '未取得作品回执，请核对平台作品列表。'
    }
  }
  close(): void {
    for (const ws of this.sockets.clients) ws.terminate()
    this.sockets.close()
    this.server.close()
    this.server.closeAllConnections()
  }
}
