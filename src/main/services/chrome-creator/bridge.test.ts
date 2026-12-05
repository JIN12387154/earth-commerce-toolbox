import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { bridgeProof, ChromeBridge, type Binding } from './bridge'

const extension = 'chrome-extension://' + 'b'.repeat(32)
describe('Chrome creator profile pairing', () => {
  let bridge: ChromeBridge
  let records: Binding[]
  let endpoint: string
  const sockets: WebSocket[] = []
  beforeEach(async () => {
    records = []
    bridge = new ChromeBridge(
      records,
      (entries) => {
        records = entries
      },
      0
    )
    await bridge.listen()
    endpoint = 'ws://127.0.0.1:' + bridge.portInUse + '/creator'
  })
  afterEach(() => {
    for (const s of sockets.splice(0)) s.terminate()
    bridge.close()
  })
  async function login(code: string, origin = extension, wrong = false, enroll = true) {
    const [, id, key] = code.split('.')
    const socket = new WebSocket(endpoint, { origin })
    sockets.push(socket)
    const [raw] = await once(socket, 'message')
    const { nonce } = JSON.parse(raw.toString())
    const client = randomBytes(24).toString('hex')
    const proof = bridgeProof(key, enroll ? 'enroll-extension' : 'extension', id, nonce, client)
    const failed = once(socket, 'close').then(() => 'closed')
    const result = once(socket, 'message').then(([message]) => JSON.parse(message.toString()).proof)
    socket.send(
      JSON.stringify({ type: 'auth', id, client, enroll, proof: wrong ? '1'.repeat(64) : proof })
    )
    return {
      socket,
      result: await Promise.race([failed, result]),
      binding: ['EC1', id, bridgeProof(key, 'binding', id, nonce, client)].join('.'),
      expected: bridgeProof(key, enroll ? 'enroll-desktop' : 'desktop', id, nonce, client)
    }
  }
  it('uses mutual proof, routes a reply only to its brand, rejects disconnect and revokes credentials', async () => {
    const code = await bridge.pair('owner')
    const { socket, result, expected } = await login(code)
    expect(result).toBe(expected)
    expect(bridge.status('owner')).toEqual({ paired: true, connected: true })
    expect(() => bridge.connection('another')).toThrow('未连接')
    const request = once(socket, 'message')
    const reply = bridge.connection('owner').call('snapshot', {}, AbortSignal.timeout(1000))
    const [raw] = await request
    const msg = JSON.parse(raw.toString())
    socket.send(JSON.stringify({ type: 'reply', id: msg.id, value: { ready: true } }))
    await expect(reply).resolves.toEqual({ ready: true })
    const inFlight = bridge.connection('owner').call('click', {}, AbortSignal.timeout(1000))
    const rejected = expect(inFlight).rejects.toThrow('未连接')
    bridge.revoke('owner')
    await rejected
    expect(records).toEqual([])
    expect((await login(code)).result).toBe('closed')
  })
  it('denies unrelated origins, wrong proofs, expired codes and another extension after enrollment', async () => {
    const web = new WebSocket(endpoint, { origin: 'https://example.test' })
    await once(web, 'error')
    const code = await bridge.pair('a')
    expect((await login(code, extension, true)).result).toBe('closed')
    expect(records).toHaveLength(0)
    const valid = await login(code)
    expect(valid.result).toBe(valid.expected)
    expect((await login(code)).result).toBe('closed')
    expect((await login(code, extension, false, false)).result).toBe('closed')
    expect(
      (await login(valid.binding, 'chrome-extension://' + 'c'.repeat(32), false, false)).result
    ).toBe('closed')
    const restored = await login(valid.binding, extension, false, false)
    expect(restored.result).toBe(restored.expected)
    const expiring = await bridge.pair('b')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000)
    try {
      expect((await login(expiring)).result).toBe('closed')
    } finally {
      clock.mockRestore()
    }
    expect(bridge.status('b').paired).toBe(false)
    const cancelled = await bridge.pair('b')
    bridge.cancelPair('b')
    expect((await login(cancelled)).result).toBe('closed')
  })
})
