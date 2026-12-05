import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)

interface ProbeResult {
  streams?: {
    start_time?: string
    duration?: string
    avg_frame_rate?: string
    r_frame_rate?: string
    tags?: Record<string, string>
  }[]
  format?: { start_time?: string; duration?: string }
  packets?: { pts_time?: string; duration_time?: string }[]
}

export interface CoverVideoMetadata {
  start: number
  end: number
  durationMs: number
  frameStepMs: number
}

function number(value?: string): number | undefined {
  if (!value) return undefined
  const result = Number(value)
  return Number.isFinite(result) ? result : undefined
}

function frameDuration(value?: string): number | undefined {
  const [numerator, denominator] = (value ?? '').split('/').map(Number)
  const duration = denominator / numerator
  return Number.isFinite(duration) && duration > 0 ? duration : undefined
}

function trackEnd(tags?: Record<string, string>): number | undefined {
  const value = Object.entries(tags ?? {}).find(([key]) => key.toUpperCase() === 'DURATION')?.[1]
  const parts = value?.split(':').map(Number)
  if (parts?.length !== 3 || !parts.every(Number.isFinite)) return undefined
  return parts[0] * 3600 + parts[1] * 60 + parts[2]
}

async function probe(ffprobe: string, path: string, settings: string[]): Promise<ProbeResult> {
  const { stdout } = await execute(
    ffprobe,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-select_streams',
      'V:0',
      ...settings,
      '-of',
      'json',
      path
    ],
    { windowsHide: true, timeout: 6500, maxBuffer: 512 * 1024 }
  )
  return JSON.parse(stdout) as ProbeResult
}

async function probeTailEnd(
  ffprobe: string,
  path: string,
  start: number,
  endHint: number,
  step: number
): Promise<number | undefined> {
  // The duration of the full container can include a longer soundtrack. Use it only
  // as a seek hint and measure the end of the primary video from its own packets.
  const packetLimit = 2400
  const positions = new Set([3, 15, 60].map((seconds) => Math.max(start, endHint - seconds)))
  for (const position of positions) {
    const { packets } = await probe(ffprobe, path, [
      '-read_intervals',
      `${position.toFixed(6)}%+#${packetLimit}`,
      '-show_packets',
      '-show_entries',
      'packet=pts_time,duration_time'
    ])
    if (!packets?.length || packets.length >= packetLimit) continue
    const end = packets.reduce((latest, packet) => {
      const timestamp = number(packet.pts_time)
      return timestamp === undefined
        ? latest
        : Math.max(latest, timestamp + (number(packet.duration_time) || step))
    }, start)
    if (end > start) return end
  }
  return undefined
}

export async function readCoverVideoMetadata(
  ffprobe: string,
  path: string
): Promise<CoverVideoMetadata> {
  const { streams, format } = await probe(ffprobe, path, [
    '-show_entries',
    'stream=start_time,duration,avg_frame_rate,r_frame_rate:stream_tags:format=start_time,duration'
  ])
  const stream = streams?.[0]
  if (!stream) throw new Error('素材中没有可取帧的视频轨道。')
  const start = number(stream.start_time) ?? number(format?.start_time) ?? 0
  const step = frameDuration(stream.avg_frame_rate) ?? frameDuration(stream.r_frame_rate) ?? 1 / 25
  const duration = number(stream.duration)
  const taggedEnd = trackEnd(stream.tags)
  const endHint = (number(format?.start_time) ?? start) + (number(format?.duration) ?? 0)
  const end =
    duration && duration > 0
      ? start + duration
      : taggedEnd && taggedEnd > start
        ? taggedEnd
        : await probeTailEnd(ffprobe, path, start, endHint, step)
  if (end === undefined || end <= start) throw new Error('无法确定主视频画面的时长。')
  return {
    start,
    end,
    durationMs: Math.max(1, Math.ceil((end - start) * 1000 - 0.0001)),
    frameStepMs: Math.max(1, Math.round(step * 1000))
  }
}
