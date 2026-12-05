import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  rmdir,
  stat
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import {
  distributionImagePresets,
  type DistributionImagePreset,
  type DistributionMediaKind
} from '../../../shared/distribution'
import type { StoredMedia } from './store'

const execute = promisify(execFile)
export const mediaExtensions: Record<DistributionMediaKind, string[]> = {
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpeg', 'mpg'],
  image: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'gif']
}

function localAbsolute(path: string): boolean {
  return isAbsolute(path) && !path.startsWith('\\\\') && !path.startsWith('//')
}

export async function mediaFileVersion(path: string): Promise<{ bytes: number; version: string }> {
  const info = await stat(path, { bigint: true })
  if (!info.isFile() || info.size <= 0n || info.size > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('所选素材为空或无法读取。')
  return {
    version: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':'),
    bytes: Number(info.size)
  }
}

export async function inspectMedia(
  input: string,
  kind: DistributionMediaKind,
  source: StoredMedia['source'],
  id: string = randomUUID()
): Promise<StoredMedia> {
  if (!localAbsolute(input)) throw new Error('请选择本机素材。')
  const path = await realpath(input).catch(() => '')
  if (!localAbsolute(path) || !mediaExtensions[kind].includes(extname(path).slice(1).toLowerCase()))
    throw new Error('素材已经移动、无法访问，或格式不受支持。')
  return { id, kind, name: basename(path), path, source, ...(await mediaFileVersion(path)) }
}

export async function unchanged(media: StoredMedia): Promise<boolean> {
  const path = await realpath(media.path).catch(() => '')
  if (path !== media.path || !localAbsolute(path)) return false
  const info = await mediaFileVersion(path).catch(() => null)
  return info?.version === media.version
}

export async function requireMedia(media: StoredMedia): Promise<StoredMedia> {
  if (!(await unchanged(media)))
    throw new Error(`「${media.name}」已移动或修改。请在本机素材列表中重新定位。`)
  return media
}

export async function copyMedia(media: StoredMedia, destination: string): Promise<void> {
  await requireMedia(media)
  await copyFile(media.path, destination)
  await requireMedia(media)
}

export async function syncMaterial(path: string): Promise<string> {
  const file = await open(path, 'r+')
  try {
    await file.sync()
  } finally {
    await file.close()
  }
  return (await mediaFileVersion(path)).version
}

function cropFilters(
  preset: DistributionImagePreset,
  { x, y }: { x: number; y: number }
): string[] {
  const { width, height } = distributionImagePresets[preset]
  return [
    // Normalize pixel aspect before scaling so anamorphic video keeps its displayed shape.
    "scale=w='max(1,round(iw*sar))':h=ih",
    'setsar=1',
    `scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2`,
    `crop=${width}:${height}:x=max(0\\,min(iw-ow\\,iw*${x}-ow/2)):y=max(0\\,min(ih-oh\\,ih*${y}-oh/2)):exact=1`,
    'setsar=1'
  ]
}

function imageArgs(
  path: string,
  filters: string[],
  quality: string,
  stream = '0:v:0',
  seek: string[] = []
): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-n',
    '-protocol_whitelist',
    'file,pipe',
    ...seek,
    '-i',
    path,
    '-map',
    stream,
    '-frames:v',
    '1',
    '-vf',
    filters.join(','),
    '-an',
    '-map_metadata',
    '-1',
    '-c:v',
    'mjpeg',
    '-pix_fmt',
    'yuvj444p',
    '-q:v',
    quality
  ]
}

export async function renderThumbnail(
  ffmpeg: string,
  input: StoredMedia,
  preset: DistributionImagePreset | undefined,
  focus: { x: number; y: number }
): Promise<string | null> {
  const filters = preset
    ? cropFilters(preset, focus)
    : ["scale=w='max(1,round(iw*sar))':h=ih", 'setsar=1']
  filters.push('scale=180:180:force_original_aspect_ratio=decrease:force_divisible_by=2')
  await requireMedia(input)
  const { stdout } = await execute(
    ffmpeg,
    [...imageArgs(input.path, filters, '5'), '-f', 'image2pipe', 'pipe:1'],
    { windowsHide: true, timeout: 10_000, maxBuffer: 256 * 1024, encoding: 'buffer' }
  )
  await requireMedia(input)
  return stdout.length ? 'data:image/jpeg;base64,' + stdout.toString('base64') : null
}

type CoverSourceEdge = 512 | 2048

function coverFilters(maxEdge: CoverSourceEdge): string[] {
  const displayWidth = 'max(1,iw*sar)'
  const scale = `min(1,${maxEdge}/max(${displayWidth},ih))`
  return [
    `scale=w='max(1,round(${displayWidth}*${scale}))':h='max(1,round(ih*${scale}))'`,
    'setsar=1'
  ]
}

function absoluteSeek(timestamp: number): string[] {
  return timestamp > 0
    ? ['-seek_timestamp', '1', '-ss', timestamp.toFixed(6), '-noaccurate_seek']
    : []
}

type CoverVideoSeek = { start: number; position: number; end: number }

async function renderCoverTail(
  ffmpeg: string,
  path: string,
  video: CoverVideoSeek,
  maxEdge: CoverSourceEdge
): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'earth-cover-frame-'))
  const image = join(folder, 'last.jpg')
  const seek = absoluteSeek(Math.max(video.start, video.end - 2))
  const args = imageArgs(path, coverFilters(maxEdge), '2', '0:V:0', seek)
  // An indexed seek limits decoding to the final window and its preceding keyframe.
  // image2 replaces the same file as frames arrive, so high-resolution GOPs never collect in RAM.
  args.splice(args.indexOf('-frames:v'), 2)
  try {
    await execute(ffmpeg, [...args, '-fps_mode', 'passthrough', '-update', '1', image], {
      windowsHide: true,
      timeout: 12_000,
      maxBuffer: 512 * 1024
    })
    return await readFile(image)
  } finally {
    await rm(image, { force: true }).catch(() => undefined)
    await rmdir(folder).catch(() => undefined)
  }
}

export async function renderCoverSource(
  ffmpeg: string,
  input: StoredMedia,
  video?: CoverVideoSeek,
  maxEdge: CoverSourceEdge = 2048
): Promise<string> {
  const filters = coverFilters(maxEdge)
  const stream = input.kind === 'video' ? '0:V:0' : '0:v:0'
  const seek: string[] = []
  if (video) {
    // Preserve the original PTS for selection. Seek by timestamps, independently of audio start.
    // A small pre-roll avoids demuxers whose seek positions round to the next packet.
    seek.push('-copyts', ...absoluteSeek(Math.max(video.start, video.position - 1)))
    filters.unshift(`select='gte(t,${video.position.toFixed(6)})'`)
  }
  await requireMedia(input)
  const atEnd = video !== undefined && video.position >= video.end
  const output = atEnd
    ? null
    : await execute(
        ffmpeg,
        [...imageArgs(input.path, filters, '2', stream, seek), '-f', 'image2pipe', 'pipe:1'],
        { windowsHide: true, timeout: 12_000, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' }
      ).catch(() => null)
  const data = output?.stdout.length
    ? output.stdout
    : video && (atEnd || output !== null)
      ? await renderCoverTail(ffmpeg, input.path, video, maxEdge).catch(() => null)
      : null
  await requireMedia(input)
  if (!data?.length) throw new Error('封面素材无法读取，请确认文件能够打开。')
  return 'data:image/jpeg;base64,' + data.toString('base64')
}

export async function renderJpeg(
  ffmpeg: string,
  input: StoredMedia,
  root: string,
  preset: DistributionImagePreset,
  focus: { x: number; y: number }
): Promise<StoredMedia> {
  const { width, height } = distributionImagePresets[preset]
  const outputId = randomUUID()
  const folder = join(root, 'images', outputId)
  const path = join(folder, `${preset}-${width}x${height}.jpg`)
  await requireMedia(input)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  try {
    await execute(
      ffmpeg,
      [...imageArgs(input.path, cropFilters(preset, focus), '2'), '-update', '1', path],
      { windowsHide: true, timeout: 60_000, maxBuffer: 512 * 1024 }
    )
    await requireMedia(input)
    await syncMaterial(path)
    return await inspectMedia(path, 'image', 'generated', outputId)
  } catch {
    await rm(path, { force: true }).catch(() => undefined)
    throw new Error(`无法从「${input.name}」导出图片，请确认素材可正常打开。`)
  }
}
