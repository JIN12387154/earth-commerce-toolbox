import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AiCloud } from './cloud'
import type { WebVideoMaterials } from '../distribution/web-publish'
import type { AiFlowRef, CloudPlatform } from '../../../shared/aitoearn'

const signal = new AbortController().signal
const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((p) => rm(p, { recursive: true, force: true })))
})
async function materials(platform: CloudPlatform): Promise<WebVideoMaterials> {
  const dir = await mkdtemp(join(tmpdir(), 'earth-ai-cloud-'))
  folders.push(dir)
  const video = join(dir, '原片.mp4'),
    cover = join(dir, '封面.png')
  await Promise.all([writeFile(video, 'local-video'), writeFile(cover, 'local-cover')])
  return {
    job: {
      id: 'local-job',
      draftId: 'draft',
      platform,
      title: '稿件',
      body: '简介 #话题',
      kind: 'video',
      mediaIds: ['v'],
      coverId: 'c',
      bilibiliCategory: '17',
      mode: 'web',
      visibility: 1,
      state: 'queued',
      message: '',
      createdAt: '',
      updatedAt: ''
    },
    mediaPaths: [video],
    coverPath: cover
  }
}
function fixture(platform: CloudPlatform, limit = 1024, disconnect = false) {
  const remote = platform === 'bilibili' ? 'bilibili' : 'KWAI'
  const account = { id: 'chosen-account', name: '我的账号', platform }
  let submitted: Record<string, unknown> = {}
  const uploads: string[] = []
  const apiKey = 'local-fixture-key'
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input)),
      path = url.pathname
    const json = (data: unknown) => Response.json({ code: 0, data })
    if (url.host === 'storage.test') {
      expect(new Headers(init?.headers).has('X-Api-Key')).toBe(false)
      uploads.push(await (init!.body as Blob).text())
      return new Response(null, { status: 200 })
    }
    expect(url.origin).toBe('https://aitoearn.cn')
    expect(new Headers(init?.headers).get('X-Api-Key')).toBe(apiKey)
    if (path.endsWith('/platforms'))
      return json([
        {
          platform: remote,
          status: 'available',
          capabilities: { publish: { supported: true } },
          mediaRules: { maxVideoSize: limit },
          contentLimits: { coverRequired: true }
        }
      ])
    if (path.endsWith('/accounts'))
      return json({ list: [{ id: account.id, type: remote, status: 1, nickname: account.name }] })
    if (path.endsWith('/auth-status')) return json({ status: 1 })
    if (path.endsWith('/tid/values'))
      return json({
        items: [{ value: 'group', label: '知识', children: [{ value: '17', label: '科普' }] }]
      })
    if (path.endsWith('/uploadSign')) {
      const b = JSON.parse(String(init?.body))
      expect(b.type).toBe('publishMedia')
      return json({ id: uploads.length + 1, uploadUrl: 'https://storage.test/put' })
    }
    if (path.endsWith('/confirm'))
      return json({ url: 'https://storage.test/saved/' + uploads.length })
    if (path.endsWith('/flows')) {
      submitted = JSON.parse(String(init?.body))
      if (disconnect) throw new Error('network lost')
      return json({
        flowId: 'remote-flow',
        tasks: [{ id: 'task', platform: remote, accountId: account.id, status: 6 }]
      })
    }
    if (path.endsWith('/flows/remote-flow'))
      return json({
        flowId: 'remote-flow',
        tasks: [
          {
            id: 'task',
            platform: remote,
            accountId: account.id,
            status: 1,
            platformWorkId: '123',
            workLink: 'https://www.bilibili.com/video/123'
          }
        ]
      })
    throw new Error('unexpected fixture request: ' + path)
  })
  return {
    api: new AiCloud(apiKey, transport),
    account,
    transport,
    uploads,
    getBody: () => submitted
  }
}
it('上传完整视频和封面，按账号分区创建一次 Flow，仅在目标平台成功后返回回执', async () => {
  const f = fixture('bilibili'),
    m = await materials('bilibili'),
    refs: AiFlowRef[] = []
  const result = await f.api.publish('bilibili', f.account, m, signal, (_message, r) => {
    if (r) refs.push({ ...r })
  })
  expect(result).toMatchObject({ state: 'submitted', workId: '123' })
  expect(f.uploads).toEqual(['local-video', 'local-cover'])
  expect(f.getBody()).toMatchObject({
    content: {
      title: m.job.title,
      body: m.job.body,
      cover: { url: 'https://storage.test/saved/2' }
    },
    items: [{ platform: 'bilibili', accountId: f.account.id, option: { tid: 17, copyright: 1 } }]
  })
  expect(refs.at(-1)).toEqual({ flowId: 'remote-flow', taskId: 'task', accountId: f.account.id })
})
it('快手按实时大小规则预检，超限时不签名或创建任务', async () => {
  const f = fixture('kuaishou', 5),
    m = await materials('kuaishou')
  const result = await f.api.publish('kuaishou', f.account, m, signal, () => {})
  expect(result.state).toBe('failed')
  expect(result.message).toContain('上限')
  expect(f.transport).toHaveBeenCalledTimes(1)
})
it('已发出创建请求后断线保留流水号以供只读查询', async () => {
  const f = fixture('kuaishou', 1024, true),
    m = await materials('kuaishou'),
    refs: AiFlowRef[] = []
  const result = await f.api.publish('kuaishou', f.account, m, signal, (_message, r) => {
    if (r) refs.push({ ...r })
  })
  expect(result.state).toBe('unknown')
  expect(refs[0].flowId).toBe(f.getBody().flowId)
  expect(f.uploads).toHaveLength(2)
})
it('仍在队列或其他账号的作品不作为本任务投稿成功', async () => {
  const api = new AiCloud('key', async () =>
    Response.json({
      code: 0,
      data: {
        flowId: 'id',
        tasks: [
          { platform: 'KWAI', accountId: 'other', status: 1, platformWorkId: 'someone-else' },
          { platform: 'KWAI', accountId: 'me', status: 6 }
        ]
      }
    })
  )
  expect(await api.receipt('kuaishou', { flowId: 'id', accountId: 'me' }, signal)).toBeUndefined()
})
it('B站旧分区或缺少所选封面时在传输前停止', async () => {
  const f = fixture('bilibili'),
    m = await materials('bilibili')
  m.job.bilibiliCategory = '旧分区'
  expect((await f.api.publish('bilibili', f.account, m, signal, () => {})).message).toContain(
    '分区'
  )
  m.coverPath = null
  expect((await f.api.publish('bilibili', f.account, m, signal, () => {})).message).toContain(
    '封面'
  )
  expect(f.uploads).toEqual([])
})
