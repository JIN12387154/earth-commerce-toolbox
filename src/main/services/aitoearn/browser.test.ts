import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { WebVideoMaterials } from '../distribution/web-publish'
import { AiBrowser } from './browser'

const brand = 'owner'
const signal = AbortSignal.timeout(30000)
let service: AiBrowser
let ws: WebSocket
let address: URL
let dir: string
let media: WebVideoMaterials

beforeEach(async () => {
  service = new AiBrowser(resolve('resources/aitoearn'), 'http://127.0.0.1:0')
  address = new URL(await service.connectionUrl(brand))
  ws = new WebSocket(address.origin.replace('http:', 'ws:') + '/connection', {
    origin: address.origin
  })
  await once(ws, 'open')
  const welcome = once(ws, 'message')
  ws.send(JSON.stringify({ type: 'hello', token: address.hash.slice(1) }))
  await welcome
  ws.send(JSON.stringify({ type: 'status', available: true }))
  await vi.waitFor(() => expect(service.connected(brand)).toBe(true))
  dir = await mkdtemp(join(tmpdir(), 'earth-provider-check-'))
  media = {
    job: {
      id: 'job',
      draftId: 'draft',
      platform: 'douyin',
      kind: 'video',
      title: '示例',
      body: '示例内容',
      mediaIds: ['video'],
      coverId: 'cover',
      mode: 'web',
      visibility: 1,
      state: 'queued',
      message: '',
      createdAt: '',
      updatedAt: ''
    },
    mediaPaths: [join(dir, 'demo.mp4')],
    coverPath: join(dir, 'demo.png')
  }
  await Promise.all([
    writeFile(media.mediaPaths[0], 'video-fixture'),
    writeFile(media.coverPath!, 'cover-fixture')
  ])
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw))
    if (m.type === 'check')
      ws.send(
        JSON.stringify({
          type: 'result',
          id: m.id,
          state: 'ready',
          uid: 'account-1',
          name: '测试账号'
        })
      )
  })
})

afterEach(async () => {
  ws?.terminate()
  service?.close()
  if (dir) await rm(dir, { force: true, recursive: true })
})

it('限定本机素材访问，在账号核对后等待实际平台作品号', async () => {
  expect(await service.check(brand, 'douyin', signal)).toMatchObject({
    ready: true,
    verifiedAccountId: 'account-1'
  })
  const pending = once(ws, 'message')
  const result = service.publish(brand, 'account-1', media, signal, () => {})
  const task = JSON.parse(String((await pending)[0]))
  expect(task).toMatchObject({
    type: 'publish',
    platform: 'douyin',
    expectedUid: 'account-1',
    title: '示例',
    videoName: 'demo.mp4'
  })
  const file = address.origin + '/material/' + task.id + '/video'
  expect((await fetch(file)).status).toBe(404)
  const authorized = { headers: { authorization: 'Bearer ' + address.hash.slice(1) } }
  expect(await (await fetch(file, authorized)).text()).toBe('video-fixture')
  const proceed = once(ws, 'message')
  ws.send(JSON.stringify({ type: 'begin', id: task.id }))
  expect(JSON.parse(String((await proceed)[0]))).toMatchObject({ type: 'proceed', id: task.id })
  ws.send(JSON.stringify({ type: 'result', id: task.id, state: 'submitted', workId: 'work-1' }))
  expect(await result).toMatchObject({ state: 'submitted', workId: 'work-1' })
  expect((await fetch(file, authorized)).status).toBe(404)
})
it('已经开始的任务在断线后保留待核对状态', async () => {
  await service.check(brand, 'douyin', signal)
  const pending = once(ws, 'message')
  const result = service.publish(brand, 'account-1', media, signal, () => {})
  const { id } = JSON.parse(String((await pending)[0]))
  const proceed = once(ws, 'message')
  ws.send(JSON.stringify({ type: 'begin', id }))
  await proceed
  ws.close()
  expect((await result).state).toBe('unknown')
})
it('账号变更时拒绝发送视频，保持其他行业档案独立', async () => {
  await service.check(brand, 'douyin', signal)
  expect((await service.publish(brand, 'another-account', media, signal, () => {})).state).toBe(
    'failed'
  )
  expect(await service.check('other-brand', 'douyin', signal)).toMatchObject({ ready: false })
})
