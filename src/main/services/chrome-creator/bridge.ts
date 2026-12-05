import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { ChromeCreatorStatus } from '../../../shared/creator-accounts'

export const chromeBridgePort = 43819
export interface Binding {
  id: string
  key: string
  brand: string
  extension: string
}
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

export function bridgeProof(
  key: string,
  role: string,
  id: string,
  nonce: string,
  client: string
): string {
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update([role, id, nonce, client].join('|'))
    .digest('hex')
}

const offline = 'Chrome 扩展未连接。请打开已配对的 Chrome，点击工具栏里的「地球带货投稿助手」重连。'
export class ChromeConnection {
  private pending = new Map<string, Pending>()
  constructor(private socket: WebSocket) {}
  reply(data: { id?: string; error?: string; value?: unknown }): void {
    const item = data.id && this.pending.get(data.id)
    if (!item) return
    if (typeof data.error === 'string') item.reject(new Error(data.error.slice(0, 240)))
    else item.resolve(data.value)
  }
  close(): void {
    for (const { reject } of this.pending.values()) reject(new Error(offline))
    this.pending.clear()
    this.socket.close()
  }
  async call<T>(op: string, args: Record<string, unknown>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted()
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error(offline)
    const id = randomUUID()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
    let onAbort: (() => void) | undefined
    try {
      return await new Promise<T>((resolve, reject) => {
        onAbort = () => reject(new Error('Chrome 操作已停止或等待响应超时。'))
        deadline.addEventListener('abort', onAbort, { once: true })
        this.pending.set(id, { resolve: (value) => resolve(value as T), reject })
        this.socket.send(JSON.stringify({ type: 'command', id, op, args }), (error) => {
          if (error) reject(new Error(offline))
        })
      })
    } finally {
      if (onAbort) deadline.removeEventListener('abort', onAbort)
      this.pending.delete(id)
    }
  }
}

export class ChromeBridge {
  private bindings: Binding[]
  private connections = new Map<string, ChromeConnection>()
  private pending?: { binding: Binding; expires: number; attempts: number }
  private http = createServer((_req, res) => {
    res.writeHead(404).end()
  })
  private ws = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
    perMessageDeflate: false
  })
  private starting?: Promise<void>
  constructor(
    bindings: Binding[],
    private persist: (bindings: Binding[]) => void,
    private port = chromeBridgePort
  ) {
    this.bindings = bindings
    this.http.on('upgrade', (req, socket, head) => {
      const port = this.http.address()
      const origin = req.headers.origin ?? ''
      if (
        !port ||
        typeof port === 'string' ||
        req.headers.host !== '127.0.0.1:' + port.port ||
        req.url !== '/creator' ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) ||
        this.ws.clients.size >= 24
      ) {
        socket.destroy()
        return
      }
      this.ws.handleUpgrade(req, socket, head, (client) => this.accept(client, origin))
    })
  }
  listen(): Promise<void> {
    if (this.starting) return this.starting
    this.starting = new Promise<void>((resolve, reject) => {
      const failed = (): void => {
        this.starting = undefined
        reject(new Error('无法打开本机 Chrome 连接端口，请关闭其他正在配对的工具箱后重试。'))
      }
      this.http.once('error', failed)
      this.http.listen(this.port, '127.0.0.1', () => {
        this.http.off('error', failed)
        resolve()
      })
    })
    return this.starting
  }
  get portInUse(): number {
    const addr = this.http.address()
    return typeof addr === 'object' && addr ? addr.port : 0
  }
  async pair(brand: string): Promise<string> {
    await this.listen()
    if (this.status(brand).paired) throw new Error('请先解除当前档案的 Chrome 配对。')
    const binding = {
      id: randomBytes(12).toString('hex'),
      key: randomBytes(32).toString('hex'),
      brand,
      extension: ''
    }
    this.pending = { binding, expires: Date.now() + 5 * 60_000, attempts: 0 }
    return ['EC1', binding.id, binding.key].join('.')
  }
  cancelPair(brand: string): void {
    if (this.pending?.binding.brand === brand) this.pending = undefined
  }
  private save(bindings: Binding[]): void {
    this.persist(bindings)
    this.bindings = bindings
  }
  revoke(brand: string): void {
    this.cancelPair(brand)
    this.save(this.bindings.filter((entry) => entry.brand !== brand))
    this.connections.get(brand)?.close()
    this.connections.delete(brand)
  }
  status(brand: string): ChromeCreatorStatus {
    return {
      paired: this.bindings.some((entry) => entry.brand === brand),
      connected: this.connections.has(brand)
    }
  }
  connection(brand: string): ChromeConnection {
    const link = this.connections.get(brand)
    if (!link) throw new Error(offline)
    return link
  }
  private accept(socket: WebSocket, extension: string): void {
    const nonce = randomBytes(32).toString('hex')
    let linked: ChromeConnection | undefined
    let owner: string | undefined
    const timeout = setTimeout(() => socket.close(), 7000)
    socket.send(JSON.stringify({ type: 'challenge', nonce }))
    socket.on('error', () => socket.terminate())
    socket.on('message', (raw, binary) => {
      try {
        if (binary) throw new Error()
        const data = JSON.parse(raw.toString())
        if (linked) {
          if (data.type === 'reply') linked.reply(data)
          else if (data.type === 'ping') socket.send('{"type":"pong"}')
          else throw new Error()
          return
        }
        if (
          data.type !== 'auth' ||
          !/^[0-9a-f]{48}$/.test(data.client) ||
          !/^[0-9a-f]{64}$/.test(data.proof)
        )
          throw new Error()
        const pending = this.pending
        const enrolling =
          pending &&
          pending.binding.id === data.id &&
          pending.expires > Date.now() &&
          pending.attempts < 5
        const entry = enrolling
          ? pending.binding
          : this.bindings.find((item) => item.id === data.id && item.extension === extension)
        if (!entry || Boolean(enrolling) !== data.enroll) throw new Error()
        const expected = bridgeProof(
          entry.key,
          enrolling ? 'enroll-extension' : 'extension',
          entry.id,
          nonce,
          data.client
        )
        if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(data.proof, 'hex'))) {
          if (enrolling) pending.attempts++
          throw new Error()
        }
        if (enrolling) {
          this.save([
            ...this.bindings.filter((item) => item.brand !== entry.brand),
            {
              ...entry,
              extension,
              key: bridgeProof(entry.key, 'binding', entry.id, nonce, data.client)
            }
          ])
          this.pending = undefined
        }
        this.connections.get(entry.brand)?.close()
        owner = entry.brand
        linked = new ChromeConnection(socket)
        this.connections.set(owner, linked)
        clearTimeout(timeout)
        socket.send(
          JSON.stringify({
            type: 'connected',
            proof: bridgeProof(
              entry.key,
              enrolling ? 'enroll-desktop' : 'desktop',
              entry.id,
              nonce,
              data.client
            )
          })
        )
      } catch {
        socket.close(1008, 'Pairing or message rejected')
      }
    })
    socket.on('close', () => {
      clearTimeout(timeout)
      if (owner && this.connections.get(owner) === linked) this.connections.delete(owner)
      linked?.close()
    })
  }
  close(): void {
    for (const socket of this.ws.clients) socket.terminate()
    this.ws.close()
    this.http.close()
  }
}
