import Database from 'better-sqlite3'
import { mkdirSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  DistributionDraft,
  DistributionJob,
  DistributionMedia
} from '../../../shared/distribution'

export interface StoredMedia extends Omit<DistributionMedia, 'available'> {
  path: string
  version: string
  catalogueId?: string
}

export interface StoredCopy {
  id: string
  folderId: string
  filename: string
  version: string
}

export interface StoredJob extends DistributionJob {
  fingerprint: string
  ownerPid?: number
  material?: {
    folderId: string
    mediaFiles: StoredCopy[]
    coverFile: StoredCopy | null
    textVersion: string
  }
}

interface QueueRow {
  json: string
}

export const now = (): string => new Date().toISOString()

function ownerAlive(pid: number | undefined): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

export function jobView(job: StoredJob): DistributionJob {
  const view: DistributionJob & Partial<Pick<StoredJob, 'fingerprint' | 'ownerPid' | 'material'>> =
    {
      ...job
    }
  delete view.fingerprint
  delete view.ownerPid
  delete view.material
  return view
}

export function mediaView(media: StoredMedia, available: boolean): DistributionMedia {
  return {
    id: media.id,
    kind: media.kind,
    name: basename(media.path),
    source: media.source,
    bytes: media.bytes,
    available
  }
}

export class DistributionStore {
  private readonly db: Database.Database

  constructor(
    readonly root: string,
    private readonly isOwnerAlive = ownerAlive
  ) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.root = realpathSync.native(root)
    this.db = new Database(join(this.root, 'distribution.db'), { timeout: 5_000 })
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = FULL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS distribution_drafts(
        brand TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(brand, id)
      );
      CREATE TABLE IF NOT EXISTS distribution_media(
        brand TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(brand, id)
      );
      CREATE TABLE IF NOT EXISTS distribution_copies(
        brand TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(brand, id)
      );
      CREATE TABLE IF NOT EXISTS distribution_jobs(
        brand TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY(brand, id), UNIQUE(brand, fingerprint)
      );
    `)
  }

  close(): void {
    this.db.close()
  }

  transaction<T>(run: () => T): T {
    return this.db.transaction(run).immediate()
  }

  drafts(brand: string): DistributionDraft[] {
    return this.list('distribution_drafts', brand)
  }

  mediaList(brand: string): StoredMedia[] {
    return this.list('distribution_media', brand)
  }

  media(brand: string, id: string): StoredMedia {
    const media = this.read<StoredMedia>('distribution_media', brand, id)
    if (!media) throw new Error('该行业中找不到这份素材，请重新选择。')
    return media
  }

  jobs(brand: string): StoredJob[] {
    return this.transaction(() =>
      this.list<StoredJob>('distribution_jobs', brand).map((job) => this.recover(brand, job))
    )
  }

  job(brand: string, id: string): StoredJob {
    return this.transaction(() => {
      const job = this.read<StoredJob>('distribution_jobs', brand, id)
      if (!job) throw new Error('该行业中找不到这条投稿任务。')
      return this.recover(brand, job)
    })
  }

  putDraft(brand: string, draft: DistributionDraft): DistributionDraft {
    this.upsert('distribution_drafts', brand, draft)
    return draft
  }

  copy(brand: string, id: string): StoredCopy | undefined {
    return this.read<StoredCopy>('distribution_copies', brand, id)
  }

  putCopy(brand: string, copy: StoredCopy, expectedFolderId?: string): StoredCopy {
    return this.transaction(() => {
      const existing = this.copy(brand, copy.id)
      if (existing && existing.folderId !== expectedFolderId) return existing
      this.upsert('distribution_copies', brand, copy)
      return copy
    })
  }

  putMedia(brand: string, assets: StoredMedia[], replaceExpectedVersion?: string): void {
    this.transaction(() => {
      if (
        replaceExpectedVersion &&
        this.media(brand, assets[0].id).version !== replaceExpectedVersion
      )
        throw new Error('素材已被另一个窗口替换，请刷新后再操作。')
      for (const media of assets) this.upsert('distribution_media', brand, media)
    })
  }

  queuedJob(brand: string, job: StoredJob): StoredJob {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO distribution_jobs (brand, id, fingerprint, json) VALUES (?, ?, ?, ?)'
      )
      .run(brand, job.id, job.fingerprint, JSON.stringify(job))
    const row = this.db
      .prepare('SELECT json FROM distribution_jobs WHERE brand = ? AND fingerprint = ?')
      .get(brand, job.fingerprint) as QueueRow
    return this.recover(brand, JSON.parse(row.json) as StoredJob)
  }

  updateJob(brand: string, id: string, update: (job: StoredJob) => StoredJob): StoredJob {
    return this.transaction(() => {
      const previous = this.job(brand, id)
      const next = update(previous)
      if (next === previous) return previous
      this.writeJob(brand, next)
      return next
    })
  }

  private recover(brand: string, job: StoredJob): StoredJob {
    if (job.state !== 'submitting' || this.isOwnerAlive(job.ownerPid)) return job
    const next: StoredJob = {
      ...job,
      state: 'unknown',
      message: '应用在抖音投稿过程中退出。请先到该账号的作品列表核对结果。',
      ownerPid: undefined,
      updatedAt: now()
    }
    this.writeJob(brand, next)
    return next
  }

  private writeJob(brand: string, job: StoredJob): void {
    this.db
      .prepare('UPDATE distribution_jobs SET json = ? WHERE brand = ? AND id = ?')
      .run(JSON.stringify(job), brand, job.id)
  }

  private read<T>(table: string, brand: string, id: string): T | undefined {
    const row = this.db
      .prepare(`SELECT json FROM ${table} WHERE brand = ? AND id = ?`)
      .get(brand, id) as QueueRow | undefined
    return row ? (JSON.parse(row.json) as T) : undefined
  }

  private list<T>(table: string, brand: string): T[] {
    const rows = this.db
      .prepare(`SELECT json FROM ${table} WHERE brand = ? ORDER BY rowid DESC`)
      .all(brand) as QueueRow[]
    return rows.map(({ json }) => JSON.parse(json) as T)
  }

  private upsert(table: string, brand: string, item: { id: string }): void {
    this.db
      .prepare(
        `
      INSERT INTO ${table} (brand, id, json) VALUES (?, ?, ?)
      ON CONFLICT(brand, id) DO UPDATE SET json = excluded.json
    `
      )
      .run(brand, item.id, JSON.stringify(item))
  }
}
