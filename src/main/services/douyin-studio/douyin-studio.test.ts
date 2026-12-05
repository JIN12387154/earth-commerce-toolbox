import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DouyinAccount } from '../../../shared/douyin-studio'
import {
  isVerifiedScopedCliVersion,
  OfficialCliError,
  OfficialCliUnknownCommandError,
  parseOfficialJson,
  parseVideoPublishHelp,
  type OfficialCommand
} from './official-cli'
import { DouyinPublisher, publishedWork, uploadedMedia } from './publish'
import { DouyinRead } from './read'

const temporaryDirs: string[] = []
async function temporary(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'earth-douyin-test-'))
  temporaryDirs.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const workId = '7421111111111111111'
const commentId = '7451111111111111111'
const cursor = '9223372036854775807'

describe('official CLI response projections', () => {
  it('distinguishes posting commands from the installed read-only CLI command list', () => {
    const readOnly = 'Available Commands:\r\n  list        List published videos\r\n  parse       Get video text\r\n\r\nFlags:\r\n  -h, --help   help for video\r\n'
    expect(parseVideoPublishHelp('douyin-open-cli version 1.0.12', readOnly)).toEqual({
      state: 'unsupported', version: '1.0.12'
    })
    const posting = 'Available Commands:\n  publish      Publish video\n  upload       Upload video\n  upload-image Upload an image for a video cover\n\nFlags:\n'
    expect(parseVideoPublishHelp('douyin-open-cli version 1.0.6', posting)).toEqual({
      state: 'available', version: '1.0.6'
    })
    expect(parseVideoPublishHelp('douyin-open-cli version 1.0.12', 'unexpected output').state).toBe('unverified')
  })

  it('enables independent account scope only for the verified Windows CLI versions', () => {
    expect(isVerifiedScopedCliVersion('douyin-open-cli version 1.0.6\r\n')).toBe(true)
    expect(isVerifiedScopedCliVersion('douyin-open-cli version 1.0.12\r\n')).toBe(true)
    expect(isVerifiedScopedCliVersion('douyin-open-cli version 1.0.12-beta\r\n')).toBe(false)
    expect(isVerifiedScopedCliVersion('douyin-open-cli version 1.0.13\r\n')).toBe(false)
    expect(isVerifiedScopedCliVersion('other-cli version 1.0.12')).toBe(false)
  })

  it('preserves numeric int64 IDs and sends the real work and comment cursors', async () => {
    const run = vi.fn<OfficialCommand>(async (args) => {
      if (args[0] === 'auth') return { logged_in: true, open_id: 'account-a' }
      if (args[0] === 'video')
        return parseOfficialJson(
          `{"data":{"Cursor":${cursor},"HasMore":true,"AwemeList":[{"ItemInfo":{"BaseInfo":
        {"Id":${workId},"Desc":"标题"},"StatisticsInfo":{"DiggCountI64":0}}}]}}`
        )
      return parseOfficialJson(`{"result":{"data":{"cursor":${cursor},"has_more":1,"comments":
        [{"cid":"${commentId}","text":"内容","user":{"nickname":"观众"}}]}}}`)
    })
    const reader = new DouyinRead(run, () => true)
    const page = await reader.works(undefined)
    expect(page).toMatchObject({
      nextCursor: cursor,
      items: [{ id: workId, likes: 0, favorites: null, comments: null, shares: null }]
    })
    await reader.works(page.nextCursor)
    expect(run).toHaveBeenCalledWith(['video', 'list', '--count', '20', '--max-time', cursor])
    const comments = await reader.comments({ workId })
    expect(comments).toMatchObject({ nextCursor: cursor, items: [{ id: commentId, likes: null }] })
    await reader.comments({ workId, cursor: comments.nextCursor })
    expect(run).toHaveBeenCalledWith([
      'comment',
      'list',
      '--video-id',
      workId,
      '--page-size',
      '20',
      '--page-token',
      cursor
    ])
    expect(parseOfficialJson('{"n":-9223372036854775808,"safe":5,"fraction":0.75}')).toEqual({
      n: '-9223372036854775808',
      safe: 5,
      fraction: 0.75
    })
  })

  it('fills up to five real recent topic samples across official pages', async () => {
    const current = Math.floor(Date.now() / 1000) - 60
    const video = (index: number, time = current): Record<string, unknown> => ({
      item_id: '742111111111111111' + index,
      title: '抖音选题 ' + index,
      nickname: '作者',
      create_time: time,
      link: 'https://www.iesdouyin.com/share/video/742111111111111111' + index + '/?tracking=tag',
      statistics: index === 1 ? { digg_count: 0 } : {}
    })
    const run = vi
      .fn<OfficialCommand>()
      .mockResolvedValueOnce({
        data: {
          cursor: 20,
          search_id: 'search-chain',
          has_more: true,
          video_list: [video(1), video(2), video(2), video(3, current - 8 * 86_400), video(4)]
        }
      })
      .mockResolvedValueOnce({
        data: {
          has_more: false,
          video_list: [
            video(5),
            video(6),
            { ...video(7), link: 'https://douyin.com.example.com/a' }
          ]
        }
      })
    const result = await new DouyinRead(run, () => true).topics({
      keyword: '--含字关键词',
      sort: 'latest'
    })
    expect(result.state).toBe('results')
    if (result.state !== 'results') throw new Error('Expected in-app search results')
    const { items } = result
    expect(items.map((item) => item.id.at(-1))).toEqual(['1', '2', '4', '5', '6'])
    expect(items[0]).toMatchObject({
      url: 'https://www.iesdouyin.com/share/video/7421111111111111111/',
      likes: 0
    })
    expect(items[1].likes).toBeNull()
    expect(run).toHaveBeenNthCalledWith(2, [
      'search',
      'video',
      '--keyword=--含字关键词',
      '--count',
      '20',
      '--publish-time',
      '7',
      '--sort-type',
      '2',
      '--cursor',
      '20',
      '--search-id=search-chain'
    ])
  })

  it('offers browser search only when the CLI does not recognize the search command', async () => {
    const run = vi
      .fn<OfficialCommand>()
      .mockRejectedValueOnce(new OfficialCliUnknownCommandError('unknown command', false))
      .mockRejectedValueOnce(new OfficialCliError('INVALID_ARGUMENT', false))
    const reader = new DouyinRead(run, () => true)
    const input = { keyword: '带货测评', sort: 'likes' }

    await expect(reader.topics(input)).resolves.toEqual({ state: 'browser' })
    await expect(reader.topics(input)).rejects.toThrow('INVALID_ARGUMENT')
  })

  it('preserves only the nickname, account hash and official PNG during authorization', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf0sAAAAASUVORK5CYII='
    const path = join(await temporary(), 'official.png')
    await writeFile(path, Buffer.from(png, 'base64'))
    const expiresAt = new Date(Date.now() + 120_000).toISOString()
    const run = vi.fn<OfficialCommand>(async (args) => {
      if (args[1] === 'status')
        return { logged_in: true, open_id: 'private-value', expires_at: expiresAt }
      if (args[1] === 'profile')
        return { data: { UserInfo: { Nickname: '帐号', OpenUid: 'private-value' } } }
      if (args.includes('--begin'))
        return {
          status: 'pending',
          qr_image_path: path,
          qr_url: 'raw-private-qr-url',
          expires_at: expiresAt
        }
      return { status: 'success' }
    })
    const reader = new DouyinRead(run, () => true)
    expect(await reader.account()).toEqual({
      installed: true,
      loggedIn: true,
      accountKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      label: '帐号',
      expiresAt
    })
    expect(await reader.login(true)).toEqual({
      status: 'pending',
      qrImage: 'data:image/png;base64,' + png,
      expiresAt,
      retryAfterSeconds: undefined
    })
    expect(run).toHaveBeenCalledWith(['auth', 'login', '--begin', '--force'], { timeoutMs: 45_000 })
    expect(await reader.login(false)).toEqual({ status: 'success' })
  })

  it('rejects comments for a known work from another previously selected account', async () => {
    let account = 'first'
    const run = vi.fn<OfficialCommand>(async (args) => {
      if (args[0] === 'auth') return { logged_in: true, open_id: account }
      if (args[0] === 'video')
        return { data: { AwemeList: [{ ItemInfo: { BaseInfo: { Id: workId } } }] } }
      throw new Error('unexpected comment request')
    })
    const reader = new DouyinRead(run, () => true)
    await reader.works(undefined)
    account = 'second'
    await expect(reader.comments({ workId })).rejects.toThrow('上一个授权账号')
    expect(run.mock.calls.filter(([args]) => args[0] === 'comment')).toHaveLength(0)
  })
})

async function publisherSetup(assertAvailable = async (): Promise<void> => undefined): Promise<{
  root: string
  path: string
  account: DouyinAccount
  run: ReturnType<typeof vi.fn<OfficialCommand>>
  makePublisher: () => DouyinPublisher
  draft: { title: string; visibility: 2 }
}> {
  const root = await temporary()
  const path = join(root, '本机成片.mp4')
  await writeFile(path, 'sample bytes')
  const account: DouyinAccount = {
    installed: true,
    loggedIn: true,
    accountKey: 'account-a',
    label: '作者甲',
    expiresAt: null
  }
  const run = vi.fn<OfficialCommand>(async (args) => {
    if (args[1] === 'upload') return { video_id: 'encrypted-media-test-id' }
    return parseOfficialJson(
      `{"http_responses":[{"body":{"data":{"error_code":0,"item_id":${workId}}}}]}`
    )
  })
  const makePublisher = (): DouyinPublisher =>
    new DouyinPublisher({
      run,
      assertAvailable,
      account: async () => ({ ...account }),
      journalDir: () => join(root, 'journal'),
      tempDir: () => root,
      media: async () => ({ durationSeconds: 1, thumbnail: null })
    })
  const draft = { title: '原标题 #确认过的话题\n第二行', visibility: 2 as const }
  return { root, path, account, run, makePublisher, draft }
}

describe('official CLI submission', () => {
  it('blocks upload if publishing was removed after preview', async () => {
    const limitation = '当前抖音 CLI 缺少发布命令。'
    const assertAvailable = vi.fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new OfficialCliError(limitation, true))
    const { path, run, makePublisher, draft } = await publisherSetup(assertAvailable)
    const publisher = makePublisher()
    const { fileKey } = await publisher.clip(path)
    const { ticket } = await publisher.preview({ ...draft, fileKey })
    await expect(publisher.submit(ticket)).resolves.toMatchObject({ state: 'failed', message: limitation })
    await expect(publisher.preview({ ...draft, fileKey })).rejects.toThrow(limitation)
    expect(run).not.toHaveBeenCalled()
  })

  it('checks only locally during preview and sends precisely that snapshot after confirmation', async () => {
    const { path, run, makePublisher, draft } = await publisherSetup()
    const publisher = makePublisher()
    const file = await publisher.clip(path)
    const preview = await publisher.preview({ ...draft, fileKey: file.fileKey })
    expect(run).not.toHaveBeenCalled()
    expect(preview).toMatchObject({
      ...draft,
      account: '作者甲',
      file: { fileName: '本机成片.mp4' }
    })
    run.mockImplementationOnce(async (args) => {
      expect(args.slice(0, 3)).toEqual(['video', 'upload', '--file'])
      expect(args.slice(4)).toEqual(['--yes', '--retries', '0'])
      expect(args[3]).not.toBe(path)
      expect(await readFile(args[3], 'utf8')).toBe('sample bytes')
      return { data: { video: { video_id: 'encrypted-media-test-id' }, error_code: 0 } }
    })
    await expect(publisher.submit(preview.ticket)).resolves.toMatchObject({
      state: 'submitted',
      workId,
      url: 'https://www.douyin.com/video/' + workId
    })
    expect(run).toHaveBeenNthCalledWith(2, ['video', 'publish', '--data', '-', '--yes'], {
      input: JSON.stringify({
        video_id: 'encrypted-media-test-id',
        text: draft.title,
        private_status: 2,
        publish_way: 0
      }),
      timeoutMs: 120_000
    })
    await expect(publisher.submit(preview.ticket)).resolves.toMatchObject({ state: 'failed' })
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('refuses to upload after an account swap or after the picked file changes', async () => {
    const { path, account, run, makePublisher, draft } = await publisherSetup()
    const publisher = makePublisher()
    const { fileKey } = await publisher.clip(path)
    const first = await publisher.preview({ ...draft, fileKey })
    account.accountKey = 'account-b'
    await expect(publisher.submit(first.ticket)).resolves.toMatchObject({
      state: 'failed',
      message: expect.stringContaining('账号已变更')
    })
    account.accountKey = 'account-a'
    const second = await publisher.preview({ ...draft, fileKey })
    await writeFile(path, 'other bytes')
    await expect(publisher.submit(second.ticket)).resolves.toMatchObject({
      state: 'failed',
      message: expect.stringContaining('视频文件已变动')
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('stops before publish when the account changes during upload', async () => {
    const { path, account, run, makePublisher, draft } = await publisherSetup()
    const publisher = makePublisher()
    const { fileKey } = await publisher.clip(path)
    const preview = await publisher.preview({ ...draft, fileKey })
    run.mockImplementationOnce(async () => {
      account.accountKey = 'account-b'
      return { video_id: 'encrypted-media-test-id' }
    })
    await expect(publisher.submit(preview.ticket)).resolves.toMatchObject({
      state: 'failed',
      message: expect.stringContaining('上传后授权账号已变更')
    })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('preserves the unknown state and blocks a copied video after restart', async () => {
    const { root, path, run, makePublisher, draft } = await publisherSetup()
    const publisher = makePublisher()
    const { fileKey } = await publisher.clip(path)
    const preview = await publisher.preview({ ...draft, fileKey })
    run.mockImplementationOnce(() => Promise.resolve({ video_id: 'encrypted-media-test-id' }))
    run.mockRejectedValueOnce(new OfficialCliError('等待抖音官方 CLI 返回超时。', false))
    await expect(publisher.submit(preview.ticket)).resolves.toMatchObject({
      state: 'unknown',
      message: expect.stringContaining('结果待核对')
    })
    const restarted = makePublisher()
    const copy = join(root, '改名后的视频.mp4')
    await writeFile(copy, 'sample bytes')
    const saved = await restarted.clip(copy)
    await expect(
      restarted.preview({ fileKey: saved.fileKey, title: '换标题', visibility: 0 })
    ).rejects.toThrow('已有这份视频')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('allows a new confirmation after a definite rejection and retires earlier tickets', async () => {
    const { path, run, makePublisher, draft } = await publisherSetup()
    const original = makePublisher()
    const { fileKey } = await original.clip(path)
    const first = await original.preview({ ...draft, fileKey })
    const stale = await original.preview({ ...draft, fileKey })
    run.mockResolvedValueOnce({ video_id: 'encrypted-media-test-id' })
    run.mockResolvedValueOnce({ data: { error_code: 2100005 } })
    await expect(original.submit(first.ticket)).resolves.toMatchObject({
      state: 'failed',
      message: expect.stringContaining('2100005')
    })
    await expect(original.submit(stale.ticket)).resolves.toMatchObject({
      state: 'failed',
      message: expect.stringContaining('重新预览')
    })
    expect(run).toHaveBeenCalledTimes(2)

    const restarted = makePublisher()
    const picked = await restarted.clip(path)
    const corrected = await restarted.preview({
      fileKey: picked.fileKey,
      title: '修正标题',
      visibility: 1
    })
    expect(run).toHaveBeenCalledTimes(2)
    await expect(restarted.submit(corrected.ticket)).resolves.toMatchObject({
      state: 'submitted',
      workId
    })
    expect(run).toHaveBeenCalledTimes(4)
    expect(JSON.parse(run.mock.calls[3][1]?.input ?? '{}')).toMatchObject({
      text: '修正标题',
      private_status: 1
    })
    const final = makePublisher()
    const checked = await final.clip(path)
    await expect(final.preview({ fileKey: checked.fileKey, ...draft })).rejects.toThrow('已提交过')
  })

  it('reserves the submission between concurrent process instances', async () => {
    const { path, run, makePublisher, draft } = await publisherSetup()
    const publishers = [makePublisher(), makePublisher()]
    const previews = await Promise.all(
      publishers.map(async (publisher) => {
        const { fileKey } = await publisher.clip(path)
        return publisher.preview({ ...draft, fileKey })
      })
    )
    const results = await Promise.all(
      publishers.map((publisher, index) => publisher.submit(previews[index].ticket))
    )
    expect(results.filter((result) => result.state === 'submitted')).toHaveLength(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('blocks a prior submission from another industry with the same account without exposing its work ID', async () => {
    const { root, path, account, run, makePublisher, draft } = await publisherSetup()
    const original = makePublisher()
    const firstClip = await original.clip(path)
    const preview = await original.preview({ ...draft, fileKey: firstClip.fileKey })
    await expect(original.submit(preview.ticket)).resolves.toMatchObject({
      state: 'submitted',
      workId
    })

    const otherIndustry = makePublisher()
    const copy = join(root, '另一个行业视频名.mp4')
    await writeFile(copy, 'sample bytes')
    const otherClip = await otherIndustry.clip(copy)
    await expect(otherIndustry.preview({ ...draft, fileKey: otherClip.fileKey })).rejects.toThrow(
      /^该账号已提交过这份视频。可到抖音作品列表核对状态。$/
    )
    account.accountKey = 'account-b'
    await expect(
      otherIndustry.preview({ ...draft, fileKey: otherClip.fileKey })
    ).resolves.toHaveProperty('ticket')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('requires a real publication acknowledgment and retains an encrypted official work ID', () => {
    expect(uploadedMedia({ video_id: 'media-id' })).toBe('media-id')
    expect(publishedWork({ video_id: 'media-id', data: { error_code: 0 } }).state).toBe('unknown')
    expect(publishedWork({ dry_run: true, submitted: false }).state).toBe('unknown')
    expect(() => publishedWork({ data: { error_code: 2100005 } })).toThrow('2100005')
    expect(publishedWork({ data: { error_code: 2100005, item_id: '@ambiguous' } }).state).toBe(
      'unknown'
    )
    expect(publishedWork({ data: { error_code: 0, item_id: '@work-id/Aa+=b' } })).toMatchObject({
      state: 'submitted',
      workId: '@work-id/Aa+=b'
    })
  })
})
