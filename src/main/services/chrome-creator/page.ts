import { open } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DistributionPlatform } from '../../../shared/distribution'
import type { CreatorControl, CreatorSnapshot } from '../distribution/web-publish-page'
import type { ChromeConnection } from './bridge'

const mime: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
}
export type ChromePurpose = 'check' | 'publish'
export class ChromeCreatorPage {
  private job = randomUUID()
  constructor(
    private link: ChromeConnection,
    readonly platform: DistributionPlatform,
    private purpose: ChromePurpose,
    private signal: AbortSignal
  ) {}
  private call<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.link.call<T>(op, { job: this.job, ...args }, this.signal)
  }
  async attach(): Promise<void> {
    await this.call('open', { platform: this.platform, purpose: this.purpose })
  }
  async close(): Promise<void> {
    await this.link.call('close', { job: this.job }, AbortSignal.timeout(3000)).catch(() => {})
  }
  snapshot(): Promise<CreatorSnapshot> {
    return this.call('snapshot')
  }
  state(control: CreatorControl): Promise<{ visible: boolean; enabled: boolean } | undefined> {
    return this.call('state', { control: control.id })
  }
  async fill(control: CreatorControl, text: string, blur = true): Promise<void> {
    await this.call('fill', { control: control.id, text, blur })
  }
  async click(control: CreatorControl): Promise<void> {
    await this.call('click', { control: control.id })
  }
  async enter(): Promise<void> {
    throw new Error('当前 Chrome 投稿平台没有标签回车操作。')
  }
  async chooseFile(control: CreatorControl, path: string): Promise<void> {
    if (this.purpose !== 'publish') throw new Error('登录检查无法发送素材。')
    const file = await open(path, 'r')
    try {
      const stat = await file.stat()
      if (!stat.isFile() || !stat.size) throw new Error('稿件素材为空或无法读取。')
      await this.call('fileStart', {
        control: control.id,
        name: basename(path),
        size: stat.size,
        mime: mime[extname(path).toLowerCase()] ?? 'application/octet-stream'
      })
      const buffer = Buffer.allocUnsafe(384 * 1024)
      let offset = 0
      while (offset < stat.size) {
        this.signal.throwIfAborted()
        const { bytesRead } = await file.read(
          buffer,
          0,
          Math.min(stat.size - offset, buffer.length),
          offset
        )
        if (!bytesRead) throw new Error('读取期间素材已改变，请重新选择。')
        await this.call('fileChunk', {
          offset,
          data: buffer.subarray(0, bytesRead).toString('base64')
        })
        offset += bytesRead
      }
      await this.call('fileEnd', { control: control.id })
    } finally {
      await file.close()
    }
  }
}
