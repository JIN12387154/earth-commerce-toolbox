import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { copyMedia, mediaFileVersion, syncMaterial } from './media'
import type { DistributionStore, StoredCopy, StoredMedia } from './store'

export class DistributionCopies {
  private readonly pending = new Map<string, Promise<StoredCopy>>()

  constructor(private readonly store: DistributionStore) {}

  path(copy: StoredCopy): string {
    return join(this.store.root, 'copies', copy.folderId, copy.filename)
  }

  async available(copy: StoredCopy): Promise<boolean> {
    const path = this.path(copy)
    const canonical = await realpath(path).catch(() => '')
    if (canonical !== path) return false
    const data = await mediaFileVersion(path).catch(() => null)
    return data?.version === copy.version
  }

  get(brand: string, media: StoredMedia): Promise<StoredCopy> {
    const id = createHash('sha256')
      .update(JSON.stringify([media.path, media.version]))
      .digest('hex')
    const key = `${brand}:${id}`
    const pending = this.pending.get(key)
    if (pending) return pending
    const operation = this.createIfNeeded(brand, id, media).finally(() => this.pending.delete(key))
    this.pending.set(key, operation)
    return operation
  }

  private async createIfNeeded(brand: string, id: string, media: StoredMedia): Promise<StoredCopy> {
    const existing = this.store.copy(brand, id)
    if (existing && (await this.available(existing))) return existing
    const copy: StoredCopy = { id, folderId: randomUUID(), filename: media.name, version: '' }
    const path = this.path(copy)
    await mkdir(join(this.store.root, 'copies', copy.folderId), { recursive: true, mode: 0o700 })
    let retained = false
    try {
      // Always copy from the original. A writable hard link could modify the user's project.
      await copyMedia(media, path)
      await syncMaterial(path)
      await chmod(path, 0o444)
      copy.version = (await mediaFileVersion(path)).version
      const selected = this.store.putCopy(brand, copy, existing?.folderId)
      retained = selected.folderId === copy.folderId
      if (retained) return selected
      if (await this.available(selected)) return selected
      throw new Error('另一窗口已变更共享素材，请重新准备。')
    } finally {
      if (!retained) {
        await chmod(path, 0o600).catch(() => undefined)
        await rm(path, { force: true }).catch(() => undefined)
      }
    }
  }
}
