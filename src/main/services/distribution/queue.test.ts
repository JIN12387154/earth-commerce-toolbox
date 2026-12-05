import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  distributionImagePresets,
  distributionPlatforms,
  type DistributionDraftInput,
  type DistributionJob,
  type DistributionMedia
} from '../../../shared/distribution'
import type { DouyinPublisher } from '../douyin-studio/publish'
import { DistributionQueue } from './queue'
import { DistributionStore } from './store'

// The Electron build carries a native module compiled for a different Node ABI.
// Keep the actual on-disk SQLite transaction and locking semantics in the Node test runner.
vi.mock('better-sqlite3', async (importOriginal) => {
  if (process.versions.electron) return importOriginal()
  const { DatabaseSync } = await import('node:sqlite')
  return {
    default: class {
      private readonly db: InstanceType<typeof DatabaseSync>
      private depth = 0

      constructor(path: string) {
        this.db = new DatabaseSync(path)
        this.db.exec('PRAGMA busy_timeout = 5000')
      }

      close(): void {
        this.db.close()
      }
      exec(sql: string): void {
        this.db.exec(sql)
      }
      prepare(sql: string): ReturnType<InstanceType<typeof DatabaseSync>['prepare']> {
        return this.db.prepare(sql)
      }
      pragma(sql: string): void {
        this.db.exec('PRAGMA ' + sql)
      }
      transaction<T>(operation: () => T): { immediate: () => T } {
        return {
          immediate: () => {
            const savepoint = `test_savepoint_${this.depth}`
            const nested = this.depth > 0
            this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE')
            this.depth++
            try {
              const result = operation()
              this.db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT')
              return result
            } catch (error) {
              this.db.exec(nested ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : 'ROLLBACK')
              throw error
            } finally {
              this.depth--
            }
          }
        }
      }
    }
  }
})

const launch = promisify(execFile)
const binarySuffix = process.platform === 'win32' ? '.exe' : ''
const ffmpeg = resolve('resources', 'ffmpeg', 'ffmpeg' + binarySuffix)
const ffprobe = resolve('resources', 'ffmpeg', 'ffprobe' + binarySuffix)

describe('distribution queue', () => {
  let temp: string
  let store: DistributionStore
  let queue: DistributionQueue

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'earth-distribution-test-'))
    store = new DistributionStore(join(temp, 'user-data'))
    queue = new DistributionQueue(store, ffmpeg)
  })

  afterEach(async () => {
    store.close()
    await rm(temp, { recursive: true, force: true })
  })

  it('persists an unfinished cover recipe and verifies brand ownership of its source', async () => {
    const { media } = await fixture('cover-draft.mp4', 'video')
    const input: DistributionDraftInput = {
      id: 'cover-draft',
      kind: 'video',
      title: '',
      body: '',
      mediaIds: [],
      targets: [],
      coverRecipe: {
        title: '',
        subtitle: '副标题草稿',
        template: 'auto',
        sourceId: media.id,
        useModel: true
      }
    }
    expect(queue.saveDraft('owner', input).coverRecipe).toEqual(input.coverRecipe)
    expect((await queue.list('owner')).drafts[0].coverRecipe).toEqual(input.coverRecipe)
    expect(() => queue.saveDraft('other', input)).toThrow()
    expect(
      queue.saveDraft('owner', { ...input, id: 'old-draft', coverRecipe: undefined })
    ).not.toHaveProperty('coverRecipe')
    const oldRecipe = { ...input.coverRecipe!, template: 'signal' as const }
    expect(queue.saveDraft('owner', { ...input, coverRecipe: oldRecipe }).coverRecipe).toEqual(
      oldRecipe
    )
    const updatedRecipe = {
      ...oldRecipe,
      template: 'dossier' as const,
      frameTimeMs: 1260,
      highlights: ['打开素材', '', '选一帧'],
      focus: { x: 0, y: 1 }
    }
    expect(queue.saveDraft('owner', { ...input, coverRecipe: updatedRecipe }).coverRecipe).toEqual(
      updatedRecipe
    )
    expect(
      (await queue.list('owner')).drafts.find(({ id }) => id === input.id)?.coverRecipe
    ).toEqual(updatedRecipe)
    expect(
      queue.saveDraft('owner', {
        ...input,
        coverRecipe: { ...updatedRecipe, sourceId: null }
      }).coverRecipe
    ).not.toHaveProperty('focus')
    expect(
      queue.saveDraft('owner', {
        ...input,
        coverRecipe: { ...updatedRecipe, focus: undefined }
      }).coverRecipe
    ).not.toHaveProperty('focus')
    for (const x of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        queue.saveDraft('owner', {
          ...input,
          coverRecipe: { ...updatedRecipe, focus: { x, y: 0.5 } }
        })
      ).toThrow('0 到 1')
    }
    expect(() =>
      queue.saveDraft('owner', {
        ...input,
        coverRecipe: { ...updatedRecipe, frameTimeMs: 1.5 }
      })
    ).toThrow('整数毫秒')
    expect(() =>
      queue.saveDraft('owner', {
        ...input,
        coverRecipe: { ...updatedRecipe, highlights: ['字'.repeat(81)] }
      })
    ).toThrow('最多 80')
  })

  it.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))(
    'seeks visible VFR frames on a delayed main video timeline and returns the true final image',
    async () => {
      const source = join(temp, 'delayed-colors.mp4')
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=red:s=800x480:r=10:d=1',
          '-f',
          'lavfi',
          '-i',
          'color=c=lime:s=800x480:r=10:d=1',
          '-f',
          'lavfi',
          '-i',
          'color=c=blue:s=800x480:r=10:d=1',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=10',
          '-filter_complex',
          '[0:v][1:v][2:v]concat=n=3:v=1:a=0,' +
            "drawbox=x=0:y=0:w=iw:h=ih:color=yellow:t=fill:enable='eq(n,29)'," +
            "select='not(eq(n,10)+eq(n,20)+eq(n,21))',setpts=PTS+5/TB[v]",
          '-map',
          '[v]',
          '-map',
          '3:a',
          '-fps_mode',
          'vfr',
          '-c:v',
          'libx264',
          '-g',
          '90',
          '-sc_threshold',
          '0',
          '-c:a',
          'aac',
          source
        ],
        { windowsHide: true }
      )
      const sourceBytes = await readFile(source)
      const [media] = await queue.addLocal('owner', [source], 'video')
      const { durationMs, frameStepMs } = await queue.coverVideoInfo('owner', { mediaId: media.id })
      expect(durationMs).toBeGreaterThan(2900)
      expect(durationMs).toBeLessThanOrEqual(3200)
      expect(frameStepMs).toBeGreaterThanOrEqual(100)
      await expect(queue.coverVideoInfo('other', { mediaId: media.id })).rejects.toThrow('找不到')
      await expect(queue.coverSource('other', { mediaId: media.id, timeMs: 1100 })).rejects.toThrow(
        '找不到'
      )
      await expect(
        queue.coverSource('owner', { mediaId: media.id, timeMs: durationMs + 1 })
      ).rejects.toThrow('超出')
      const pixel = async (timeMs?: number, preview = false): Promise<number[]> => {
        const jpeg = await queue.coverSource('owner', { mediaId: media.id, timeMs, preview })
        const frame = join(temp, 'probe-cover.jpg')
        await writeFile(frame, Buffer.from(jpeg.split(',')[1], 'base64'))
        if (timeMs === 1500) {
          const { stdout } = await launch(
            ffprobe,
            ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', frame],
            { windowsHide: true }
          )
          expect(JSON.parse(stdout).streams[0]).toMatchObject(
            preview ? { width: 512, height: 307 } : { width: 800, height: 480 }
          )
        }
        const { stdout } = await launch(
          ffmpeg,
          [
            '-v',
            'error',
            '-i',
            frame,
            '-vf',
            'scale=1:1',
            '-pix_fmt',
            'rgb24',
            '-f',
            'rawvideo',
            'pipe:1'
          ],
          { windowsHide: true, encoding: 'buffer' }
        )
        return Array.from(stdout)
      }
      const colors: [number | undefined, number[]][] = [
        [undefined, [255, 0, 0]],
        [0, [255, 0, 0]],
        [899, [255, 0, 0]],
        [950, [0, 255, 0]],
        [1500, [0, 255, 0]],
        [1950, [0, 0, 255]],
        [2499, [0, 0, 255]],
        [2899, [255, 255, 0]],
        [durationMs, [255, 255, 0]]
      ]
      for (const [time, expected] of colors) {
        const sampled = await pixel(time)
        expect(
          sampled.map((channel) => (channel > 128 ? 255 : 0)),
          `pixel at ${time}`
        ).toEqual(expected)
        if (time === 950 || time === 1500 || time === 1950 || time === durationMs) {
          expect(
            (await pixel(time, true)).map((channel) => (channel > 128 ? 255 : 0)),
            `preview pixel at ${time}`
          ).toEqual(expected)
        }
      }
      expect(await readFile(source)).toEqual(sourceBytes)
      await writeFile(source, 'changed')
      await expect(queue.coverVideoInfo('owner', { mediaId: media.id })).rejects.toThrow(
        '已移动或修改'
      )
      await expect(queue.coverSource('owner', { mediaId: media.id, timeMs: 1500 })).rejects.toThrow(
        '已移动或修改'
      )
      await expect(
        queue.coverSource('owner', { mediaId: media.id, timeMs: 1500, preview: true })
      ).rejects.toThrow('已移动或修改')
    },
    30_000
  )

  it.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))(
    'uses the rotated main video instead of embedded artwork in a one-frame clip',
    async () => {
      const source = join(temp, 'short.mp4')
      const attachment = join(temp, 'embedded-cover.jpg')
      const rotated = join(temp, 'rotated-with-art.mp4')
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=magenta:s=120x80:r=25',
          '-frames:v',
          '1',
          source
        ],
        { windowsHide: true }
      )
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=green:s=96x96',
          '-frames:v',
          '1',
          '-update',
          '1',
          attachment
        ],
        { windowsHide: true }
      )
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-display_rotation',
          '90',
          '-i',
          source,
          '-i',
          attachment,
          '-map',
          '1:v:0',
          '-map',
          '0:v:0',
          '-c',
          'copy',
          '-disposition:v:0',
          'attached_pic',
          '-disposition:v:1',
          'default',
          rotated
        ],
        { windowsHide: true }
      )
      const [video] = await queue.addLocal('owner', [rotated], 'video')
      const [image] = await queue.addLocal('owner', [attachment], 'image')
      const info = await queue.coverVideoInfo('owner', { mediaId: video.id })
      expect(info).toEqual({ durationMs: 40, frameStepMs: 40 })
      await expect(queue.coverVideoInfo('owner', { mediaId: image.id })).rejects.toThrow('视频素材')
      await expect(queue.coverSource('owner', { mediaId: image.id, timeMs: 1 })).rejects.toThrow(
        '图片素材'
      )
      for (const timeMs of [0, 1, 39, 40]) {
        const jpeg = await queue.coverSource('owner', { mediaId: video.id, timeMs })
        const frame = join(temp, 'short-cover.jpg')
        await writeFile(frame, Buffer.from(jpeg.split(',')[1], 'base64'))
        const { stdout } = await launch(
          ffprobe,
          ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', frame],
          { windowsHide: true }
        )
        expect(JSON.parse(stdout).streams[0]).toMatchObject({ width: 80, height: 120 })
      }
    },
    30_000
  )

  it.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))(
    'exports a high resolution cover source and saves exactly one verified JPEG per preset',
    async () => {
      const images: { preset: string; dataUrl: string }[] = []
      for (const [preset, { width, height }] of Object.entries(distributionImagePresets)) {
        const path = join(temp, preset + '.jpg')
        await launch(
          ffmpeg,
          [
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            `testsrc=s=${width}x${height}`,
            '-pix_fmt',
            'yuvj444p',
            '-frames:v',
            '1',
            '-update',
            '1',
            path
          ],
          { windowsHide: true }
        )
        images.push({
          preset,
          dataUrl: 'data:image/jpeg;base64,' + (await readFile(path)).toString('base64')
        })
      }
      await expect(
        queue.saveCovers('owner', {
          title: '封面',
          images: [images[0], images[1], images[2], { ...images[3], dataUrl: images[0].dataUrl }]
        })
      ).rejects.toThrow('重复')
      const wrongSize = await readFile(join(temp, 'bili.jpg'))
      wrongSize[wrongSize.length - 1] = 0
      await expect(
        queue.saveCovers('owner', {
          title: '封面',
          images: [
            ...images.slice(0, 3),
            { ...images[3], dataUrl: 'data:image/jpeg;base64,' + wrongSize.toString('base64') }
          ]
        })
      ).rejects.toThrow('JPEG 数据无效')
      await expect(
        queue.saveCovers('owner', {
          title: '封面',
          images: [
            images[0],
            images[1],
            { ...images[2], dataUrl: images[3].dataUrl },
            { ...images[3], dataUrl: images[2].dataUrl }
          ]
        })
      ).rejects.toThrow('1920 × 1080')
      expect((await queue.list('owner')).media).toHaveLength(0)
      expect(await readdir(join(store.root, 'covers'))).toEqual([])

      const exported = await queue.saveCovers('owner', { title: '../完整标题', images })
      expect(exported).toHaveLength(4)
      const paths = exported.map(({ media }) => store.media('owner', media.id).path)
      expect(new Set(paths.map((path) => dirname(path))).size).toBe(1)
      expect(dirname(dirname(paths[0]))).toBe(join(await realpath(store.root), 'covers'))
      expect((await queue.list('other')).media).toHaveLength(0)
      expect((await queue.list('owner')).media).toHaveLength(4)

      const source = join(temp, 'high-resolution.png')
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc=s=3000x1600',
          '-frames:v',
          '1',
          '-update',
          '1',
          source
        ],
        { windowsHide: true }
      )
      const [media] = await queue.addLocal('owner', [source], 'image')
      await expect(async () => queue.coverSource('other', { mediaId: media.id })).rejects.toThrow()
      const dataUrl = await queue.coverSource('owner', { mediaId: media.id })
      const rendered = join(temp, 'cover-source.jpg')
      await writeFile(rendered, Buffer.from(dataUrl.split(',')[1], 'base64'))
      const { stdout } = await launch(
        ffprobe,
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name,width,height,sample_aspect_ratio',
          '-of',
          'json',
          rendered
        ],
        { windowsHide: true }
      )
      expect(JSON.parse(stdout).streams[0]).toMatchObject({
        codec_name: 'mjpeg',
        width: 2048,
        height: 1092,
        sample_aspect_ratio: '1:1'
      })
      await writeFile(source, 'modified source')
      await expect(queue.coverSource('owner', { mediaId: media.id })).rejects.toThrow(
        '已移动或修改'
      )
    },
    30_000
  )

  async function fixture(
    name: string,
    type: 'image' | 'video' = 'image'
  ): Promise<{ path: string; media: DistributionMedia }> {
    const path = join(temp, name)
    await writeFile(path, 'temporary fixture ' + name)
    const [media] = await queue.addLocal('owner', [path], type)
    return { path, media }
  }

  it('saves a multi-image draft and atomically deduplicates five platform jobs across connections', async () => {
    const { media: base } = await fixture('base.jpg')
    const { media: cover } = await fixture('cover.png')
    const { media: alternate } = await fixture('alternate.webp')
    const draft: DistributionDraftInput = {
      id: 'draft-a',
      kind: 'images',
      title: '共用标题',
      body: '共用正文',
      mediaIds: [base.id, cover.id],
      coverId: cover.id,
      targets: distributionPlatforms.map((platform) => ({
        platform,
        ...(platform === 'xiaohongshu'
          ? { title: '小红书标题', body: '小红书正文', mediaIds: [alternate.id], coverId: null }
          : {})
      }))
    }
    const jobs = queue.enqueue('owner', draft)
    const secondStore = new DistributionStore(store.root)
    try {
      const secondQueue = new DistributionQueue(secondStore, ffmpeg)
      expect(secondQueue.enqueue('owner', draft).map((job) => job.id)).toEqual(
        jobs.map((job) => job.id)
      )
      expect(jobs).toHaveLength(5)
      expect((await secondQueue.list('owner')).drafts[0].mediaIds).toEqual([base.id, cover.id])
      expect((await secondQueue.list('other')).jobs).toEqual([])
      expect(() => secondQueue.enqueue('other', draft)).toThrow('找不到这份素材')
      expect(() => secondQueue.job('other', jobs[0].id)).toThrow('找不到')
      const xhs = jobs.find((job) => job.platform === 'xiaohongshu')!
      const handoff = await secondQueue.prepareWeb('owner', xhs.id)
      expect(handoff.coverPath).toBeNull()
      expect(handoff.mediaPaths).toHaveLength(1)
      expect(await readFile(handoff.mediaPaths[0], 'utf8')).toContain('alternate.webp')
      expect(await readFile(handoff.copyPath, 'utf8')).toBe('\ufeff小红书标题\n\n小红书正文')
      expect(() => secondQueue.recordManual('owner', xhs.id, { state: 'submitted' })).toThrow(
        '请先进入'
      )
      secondQueue.webOpened('owner', xhs.id)
      expect(() =>
        secondQueue.recordManual('owner', xhs.id, {
          state: 'submitted',
          url: 'https://bilibili.com/video/BV1'
        })
      ).toThrow('该平台')
      expect(
        secondQueue.recordManual('owner', xhs.id, {
          state: 'submitted',
          url: 'https://www.xiaohongshu.com/explore/123'
        }).receipt
      ).toMatchObject({ source: 'manual' })
      expect(() => secondQueue.ensureWebOpening('owner', xhs.id)).toThrow('避免重复投稿')
      expect((await queue.prepareWeb('owner', xhs.id)).folder).toBe(handoff.folder)
    } finally {
      secondStore.close()
    }
  })

  it('keeps the preferred CLI mode and cover when this Douyin task needs the web creator page', async () => {
    const { media: video } = await fixture('douyin-video.mp4', 'video')
    const { media: cover } = await fixture('douyin-cover.jpg')
    const draft: DistributionDraftInput = {
      id: 'douyin-web-fallback',
      kind: 'video',
      title: '自选封面的视频',
      body: '',
      mediaIds: [video.id],
      targets: [{ platform: 'douyin', mode: 'douyin-cli', coverId: cover.id }]
    }
    const [job] = queue.enqueue('owner', draft, ['douyin'], 'web')
    expect(job).toMatchObject({ mode: 'web', coverId: cover.id, state: 'queued' })
    expect((await queue.list('owner')).drafts[0].targets[0]).toMatchObject(draft.targets[0])
    expect(queue.enqueue('owner', draft, ['douyin'], 'web')[0].id).toBe(job.id)
    expect(queue.webOpened('owner', job.id)).toMatchObject({ state: 'handed_off' })
  })

  it('reports moved files, rebinds the original media ID and preserves a completed material copy', async () => {
    const { path, media } = await fixture('first.jpg')
    const renamed = join(temp, 'renamed.jpg')
    const draft: DistributionDraftInput = {
      id: 'rebind',
      kind: 'images',
      title: '动态',
      body: '',
      mediaIds: [media.id],
      targets: [{ platform: 'bilibili' }]
    }
    const [job] = queue.enqueue('owner', draft)
    await rename(path, renamed)
    expect((await queue.list('owner')).media[0].available).toBe(false)
    await expect(queue.prepareWeb('owner', job.id)).rejects.toThrow('重新定位')
    const [rebound] = await queue.addLocal('owner', [renamed], 'image', media.id)
    expect(rebound).toMatchObject({ id: media.id, name: 'renamed.jpg', available: true })
    expect(queue.enqueue('owner', draft)[0].id).toBe(job.id)
    const material = await queue.prepareWeb('owner', job.id)
    await rm(renamed)
    expect((await queue.prepareWeb('owner', job.id)).folder).toBe(material.folder)
    expect(await readFile(material.mediaPaths[0], 'utf8')).toContain('first.jpg')
  })

  it('shares one read-only video across destinations, detects modifications and preserves original files', async () => {
    const { path, media } = await fixture('shared.mp4', 'video')
    const draft: DistributionDraftInput = {
      id: 'shared',
      kind: 'video',
      title: '标题',
      body: '正文',
      mediaIds: [media.id],
      targets: [
        { platform: 'kuaishou' },
        { platform: 'weixin', title: '视频号标题' },
        { platform: 'xiaohongshu', mediaIds: [] }
      ]
    }
    const [first, second] = queue.enqueue('owner', draft, ['kuaishou', 'weixin'])
    expect((await queue.list('owner')).drafts[0].targets).toHaveLength(3)
    const otherStore = new DistributionStore(store.root)
    try {
      const otherQueue = new DistributionQueue(otherStore, ffmpeg)
      const [left, right] = await Promise.all([
        queue.prepareWeb('owner', first.id),
        otherQueue.prepareWeb('owner', second.id)
      ])
      expect(left.mediaPaths).toEqual(right.mediaPaths)
      expect(left.copyPath).not.toBe(right.copyPath)
      expect(await readFile(right.copyPath, 'utf8')).toContain('视频号标题')
      const shared = left.mediaPaths[0]
      await chmod(shared, 0o600)
      await writeFile(shared, 'edited material')
      const refreshed = await queue.prepareWeb('owner', first.id)
      expect(refreshed.mediaPaths[0]).not.toBe(shared)
      expect((await otherQueue.prepareWeb('owner', second.id)).mediaPaths).toEqual(
        refreshed.mediaPaths
      )
      expect(await readFile(shared, 'utf8')).toBe('edited material')
      expect(await readFile(path, 'utf8')).toBe('temporary fixture shared.mp4')
      expect(await readFile(refreshed.mediaPaths[0], 'utf8')).toBe('temporary fixture shared.mp4')
    } finally {
      otherStore.close()
    }
  })

  it('requires a current confirmation ticket and retains the platform receipt after double clicks', async () => {
    const { media } = await fixture('clip.mp4', 'video')
    const [job] = queue.enqueue('owner', {
      id: 'douyin',
      kind: 'video',
      title: '标题',
      body: '正文',
      mediaIds: [media.id],
      targets: [{ platform: 'douyin', mode: 'douyin-cli' }]
    })
    let finish!: (value: { state: 'submitted'; message: string; workId: string }) => void
    let entered!: () => void
    const began = new Promise<void>((resolve) => {
      entered = resolve
    })
    const publisher = {
      clip: vi.fn().mockResolvedValue({ fileKey: 'clip' }),
      preview: vi.fn().mockResolvedValue({ ticket: 'ticket' }),
      submit: vi.fn(() => {
        entered()
        return new Promise((resolve) => {
          finish = resolve
        })
      })
    }
    const cli = publisher as unknown as DouyinPublisher
    await expect(queue.submitDouyin('owner', job.id, 'ticket', cli)).rejects.toThrow('重新预览')
    await queue.previewDouyin('owner', job.id, cli)
    expect(publisher.preview).toHaveBeenCalledWith({
      fileKey: 'clip',
      title: '标题\n\n正文',
      visibility: 1
    })
    const first = queue.submitDouyin('owner', job.id, 'ticket', cli)
    await began
    expect((await queue.submitDouyin('owner', job.id, 'ticket', cli)).state).toBe('submitting')
    finish({ state: 'submitted', message: '官方已收到', workId: '123' })
    expect((await first).receipt).toMatchObject({ source: 'platform', workId: '123' })
    expect((await queue.submitDouyin('owner', job.id, 'ticket', cli)).state).toBe('submitted')
    expect(publisher.submit).toHaveBeenCalledTimes(1)
  })

  it('publishes a web video once using the current file instead of a previous handoff copy', async () => {
    const initial = await fixture('first-clip.mp4', 'video')
    const draft: DistributionDraftInput = {
      id: 'browser-publish',
      kind: 'video',
      title: '当前稿件',
      body: '正文 #教程',
      mediaIds: [initial.media.id],
      targets: [{ platform: 'bilibili', bilibiliCategory: '知识/科学科普' }]
    }
    const [job] = queue.enqueue('owner', draft)
    const previousHandoff = await queue.prepareWeb('owner', job.id)
    queue.webOpened('owner', job.id)
    const replacement = join(temp, 'updated.mp4')
    await rename(initial.path, replacement)
    await writeFile(replacement, 'updated materials')
    await queue.addLocal('owner', [replacement], 'video', initial.media.id)
    const notify = vi.fn()
    let began!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => { began = resolve })
    const finished = new Promise<void>((resolve) => { release = resolve })
    const publisher = vi.fn(async (input: { mediaPaths: string[]; job: DistributionJob }, progress: (message: string) => void) => {
      progress('测试发布进度')
      began()
      await finished
      expect(input.mediaPaths).not.toEqual(previousHandoff.mediaPaths)
      expect(await readFile(input.mediaPaths[0], 'utf8')).toBe('updated materials')
      expect(input.job.bilibiliCategory).toBe('知识/科学科普')
      return { state: 'submitted' as const, message: '已受理', workId: 'BVTest' }
    })
    const publishing = queue.publishWebVideo('owner', job.id, publisher, notify)
    await started
    expect(await queue.publishWebVideo('owner', job.id, publisher, notify)).toMatchObject({ state: 'submitting' })
    release()
    expect(await publishing).toMatchObject({ state: 'submitted', browserPublish: true, receipt: { source: 'platform', workId: 'BVTest' } })
    expect(await queue.publishWebVideo('owner', job.id, publisher, notify)).toMatchObject({ state: 'submitted' })
    expect(publisher).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ state: 'submitting', message: '测试发布进度' }))
  })

  it('recovers interrupted submits as unknown and preserves the prior task on repeat enqueue', async () => {
    const { media } = await fixture('clip.mp4', 'video')
    const draft: DistributionDraftInput = {
      id: 'restart',
      kind: 'video',
      title: '标题',
      body: '',
      mediaIds: [media.id],
      targets: [{ platform: 'douyin', mode: 'douyin-cli' }]
    }
    const [job] = queue.enqueue('owner', draft)
    store.updateJob('owner', job.id, (item) => ({
      ...item,
      state: 'submitting',
      ownerPid: process.pid
    }))
    store.close()
    store = new DistributionStore(join(temp, 'user-data'), () => false)
    queue = new DistributionQueue(store, ffmpeg)
    expect(queue.enqueue('owner', draft)[0]).toMatchObject({ id: job.id, state: 'unknown' })
    await expect(queue.previewDouyin('owner', job.id, {} as DouyinPublisher)).rejects.toThrow(
      '无法重新'
    )
    expect(
      queue.recordManual('owner', job.id, {
        state: 'submitted',
        workId: 'checked-by-user'
      }).receipt
    ).toMatchObject({ source: 'manual', workId: 'checked-by-user' })
  })

  it.skipIf(!existsSync(ffmpeg) || !existsSync(ffprobe))(
    'exports all bundled FFmpeg JPEG templates from images and the first video frame',
    async () => {
      const photo = join(temp, 'source.png')
      const clip = join(temp, 'source.mp4')
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=240x160:r=10',
          '-frames:v',
          '1',
          '-update',
          '1',
          photo
        ],
        { windowsHide: true }
      )
      await launch(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=240x160:r=10',
          '-t',
          '0.3',
          '-pix_fmt',
          'yuv420p',
          clip
        ],
        { windowsHide: true }
      )
      const photoBefore = await readFile(photo)
      const [image] = await queue.addLocal('owner', [photo], 'image')
      const [video] = await queue.addLocal('owner', [clip], 'video')
      await expect(queue.coverSource('owner', { mediaId: video.id })).resolves.toMatch(
        /^data:image\/jpeg;base64,/
      )
      const thumb = await queue.thumbnail('owner', {
        mediaId: video.id,
        preset: 'portrait',
        focus: { x: 0.25, y: 0.7 }
      })
      expect(thumb).toMatch(/^data:image\/jpeg;base64,/)
      for (const [preset, size] of Object.entries(distributionImagePresets)) {
        const outputs = await queue.generateImages('owner', {
          mediaIds: [image.id, video.id],
          preset,
          focus: { x: 0.25, y: 0.7 }
        })
        expect(outputs).toHaveLength(2)
        for (const asset of outputs) {
          const path = store.media('owner', asset.id).path
          const { stdout } = await launch(
            ffprobe,
            [
              '-v',
              'error',
              '-show_entries',
              'stream=codec_name,width,height,sample_aspect_ratio',
              '-of',
              'json',
              path
            ],
            { windowsHide: true }
          )
          const probe = JSON.parse(stdout)
          expect(probe.streams[0]).toMatchObject({
            codec_name: 'mjpeg',
            ...size,
            sample_aspect_ratio: '1:1'
          })
        }
      }
      expect(await readFile(photo)).toEqual(photoBefore)
    },
    30_000
  )
})
