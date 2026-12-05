import { useEffect, useState } from 'react'
import { FileImage, Film } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { formatBytes } from '@/lib/format'
import {
  distributionImagePresets,
  type DistributionDraftInput,
  type DistributionImagePreset,
  type DistributionMedia
} from '@shared/distribution'

const cropOptions: { id: DistributionImagePreset; name: string; note: string }[] = [
  { id: 'story', name: '9:16 竖屏封面', note: '抖音、快手、视频号' },
  { id: 'portrait', name: '3:4 竖版图文', note: '小红书、抖音图集' },
  { id: 'bili', name: 'B站视频封面', note: '1146:717 横封面' },
  { id: 'landscape', name: '16:9 横版封面', note: '横版视频和封面' }
]
type Focus = { x: number; y: number }

export function MediaThumb({
  brandId,
  media,
  preset,
  focus
}: {
  brandId: string
  media?: DistributionMedia
  preset?: DistributionImagePreset
  focus?: Focus
}): React.JSX.Element {
  const [thumbnail, setThumbnail] = useState<{ key: string; url: string } | null>(null)
  const id = media?.available ? media.id : ''
  const x = focus?.x
  const y = focus?.y
  const key = JSON.stringify([brandId, id, preset, x, y])

  useEffect(() => {
    let canceled = false
    if (!id) return
    const timer = window.setTimeout(() => {
      void window.api.distribution
        .thumbnail({
          brandId,
          mediaId: id,
          preset,
          focus: x === undefined || y === undefined ? undefined : { x, y }
        })
        .then((url) => {
          if (!canceled && url) setThumbnail({ key, url })
        })
        .catch(() => undefined)
    }, 160)
    return () => {
      canceled = true
      window.clearTimeout(timer)
    }
  }, [brandId, id, key, preset, x, y])

  return (
    <span className="dys-media-thumb" aria-hidden="true">
      {thumbnail?.key === key ? (
        <img src={thumbnail.url} alt="" />
      ) : media?.kind === 'video' ? (
        <Film />
      ) : (
        <FileImage />
      )}
    </span>
  )
}

export function MediaList({
  brandId,
  assets,
  busy,
  remove,
  locate,
  reorder
}: {
  brandId: string
  assets: DistributionMedia[]
  busy: boolean
  remove?(id: string): void
  locate(id: string): void
  reorder?(id: string, direction: -1 | 1): void
}): React.JSX.Element {
  return (
    <>
      {assets.map((item, index) => (
        <div key={item.id} className="dys-material">
          <MediaThumb brandId={brandId} media={item} />
          <div className="min-w-0 flex-1">
            <strong title={item.name} className="dys-truncate">
              {item.name}
            </strong>
            <p className={item.available ? 'dys-muted' : 'dys-error'}>
              {item.available ? formatBytes(item.bytes) : '文件位置已失效'}
            </p>
          </div>
          <div className="dys-material-actions">
            {!item.available && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => locate(item.id)}>
                重新定位
              </Button>
            )}
            {reorder && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || index === 0}
                  aria-label={`上移 ${item.name}`}
                  onClick={() => reorder(item.id, -1)}
                >
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || index === assets.length - 1}
                  aria-label={`下移 ${item.name}`}
                  onClick={() => reorder(item.id, 1)}
                >
                  ↓
                </Button>
              </>
            )}
            {remove && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`移除 ${item.name}`}
                onClick={() => remove(item.id)}
              >
                移除
              </Button>
            )}
          </div>
        </div>
      ))}
    </>
  )
}

export default function PublishMaterials({
  brandId,
  draft,
  media,
  busy,
  update,
  switchKind,
  pick,
  openCoverStudio,
  locate,
  crop,
  revealMedia
}: {
  brandId: string
  draft: DistributionDraftInput
  media: DistributionMedia[]
  busy: boolean
  update(change: Partial<DistributionDraftInput>): void
  switchKind(kind: DistributionDraftInput['kind']): void
  pick(kind: 'asset' | 'cover'): void
  openCoverStudio(): void
  locate(id: string): void
  crop(
    ids: string[],
    preset: DistributionImagePreset,
    focus: Focus
  ): Promise<DistributionMedia[] | undefined>
  revealMedia(mediaId: string): void
}): React.JSX.Element {
  const [preset, setPreset] = useState<DistributionImagePreset>('story')
  const [focus, setFocus] = useState<Focus>({ x: 0.5, y: 0.5 })
  const [generated, setGenerated] = useState<DistributionMedia[]>([])
  const [cropSource, setCropSource] = useState('')
  const assets = draft.mediaIds.flatMap((id) => media.find((item) => item.id === id) ?? [])
  const cover = media.find((item) => item.id === draft.coverId)
  const cropSources = media.filter(
    (item) => item.available && (item.kind === 'image' || draft.mediaIds.includes(item.id))
  )
  const source =
    cropSources.find(({ id }) => id === cropSource) ??
    (cover?.available ? cover : assets.find((item) => item.available))
  const canBatch =
    draft.kind === 'images' && !!assets.length && assets.every(({ available }) => available)
  const titleLength = Array.from(draft.title).length

  async function generate(batch: boolean): Promise<void> {
    const ids = batch ? assets.map(({ id }) => id) : source ? [source.id] : []
    if (!ids.length) return
    const result = await crop(ids, preset, focus)
    if (result?.length) setGenerated(result)
  }

  return (
    <section className="dys-card dys-publishing-materials">
      <div className="dys-between">
        <h2>稿件素材与本机裁图</h2>
        <div className="dys-segment" aria-label="稿件类型">
          <button
            type="button"
            aria-pressed={draft.kind === 'video'}
            disabled={busy}
            onClick={() => switchKind('video')}
          >
            视频成片
          </button>
          <button
            type="button"
            aria-pressed={draft.kind === 'images'}
            disabled={busy}
            onClick={() => switchKind('images')}
          >
            图文图集
          </button>
        </div>
      </div>
      <label className="dys-form-field">
        <span className="dys-between">
          <strong>通用标题</strong>
          <span className="dys-muted">{titleLength} 字</span>
        </span>
        <Input
          placeholder="输入投稿标题"
          value={draft.title}
          disabled={busy}
          onChange={(event) => update({ title: event.target.value })}
        />
      </label>
      <label className="dys-form-field">
        <span className="dys-between">
          <strong>正文简介与话题</strong>
          <span className="dys-muted">可为每个平台单独改写</span>
        </span>
        <Textarea
          rows={3}
          placeholder="输入作品简介和话题"
          value={draft.body}
          disabled={busy}
          onChange={(event) => update({ body: event.target.value })}
        />
      </label>
      <div className="dys-between">
        <strong>{draft.kind === 'video' ? '本机成片' : '图集素材'}</strong>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => pick('asset')}>
          {draft.kind === 'video' ? (assets.length ? '更换成片' : '选择成片') : '添加图片'}
        </Button>
      </div>
      {assets.length ? (
        <MediaList
          brandId={brandId}
          assets={assets}
          busy={busy}
          locate={locate}
          remove={(id) => update({ mediaIds: draft.mediaIds.filter((asset) => asset !== id) })}
          reorder={
            draft.kind === 'images'
              ? (id, direction) => {
                  const next = [...draft.mediaIds]
                  const index = next.indexOf(id)
                  next.splice(index, 1)
                  next.splice(index + direction, 0, id)
                  update({ mediaIds: next })
                }
              : undefined
          }
        />
      ) : (
        <div className="dys-material dys-muted">
          {draft.kind === 'video'
            ? '从电脑选择要投稿的视频。'
            : '添加图片后可按阅读顺序排列。'}
        </div>
      )}
      <div className="dys-between">
        <strong>通用封面</strong>
        <div className="dys-inline">
          <Button size="sm" disabled={busy} onClick={openCoverStudio}>
            制作封面
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => pick('cover')}>
            {cover ? '更换封面' : '选择封面'}
          </Button>
        </div>
      </div>
      {cover ? (
        <MediaList
          brandId={brandId}
          assets={[cover]}
          busy={busy}
          locate={locate}
          remove={() => update({ coverId: null })}
        />
      ) : (
        <p className="dys-muted">
          {draft.kind === 'images'
            ? '可选单独封面，或在平台使用图集首张。'
            : '自选封面会交给创作台网页上传。'}
        </p>
      )}
      <div className="dys-between">
        <strong>封面裁切预设</strong>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !source}
          onClick={() => void generate(false)}
        >
          生成裁图
        </Button>
      </div>
      <p className="dys-muted">视频快速裁图使用首帧。要选其他画面，打开「制作封面」。</p>
      <div className="dys-crop-grid">
        {cropOptions.map((option) => {
          const size = distributionImagePresets[option.id]
          return (
            <button
              type="button"
              key={option.id}
              className="dys-crop-tile"
              aria-pressed={preset === option.id}
              disabled={busy}
              onClick={() => setPreset(option.id)}
            >
              <MediaThumb brandId={brandId} media={source} preset={option.id} focus={focus} />
              <span>
                <strong>{option.name}</strong>
                <span className="dys-crop-dim">
                  {size.width}×{size.height}
                </span>
                <span className="dys-muted">{option.note}</span>
              </span>
            </button>
          )
        })}
      </div>
      {source && (
        <details className="dys-publish-details">
          <summary>裁图原图与构图调整</summary>
          <div className="dys-stack">
            <label className="dys-form-field">
              <span>裁图来源</span>
              <select
                className="dys-select w-full"
                value={source.id}
                disabled={busy}
                onChange={(event) => setCropSource(event.target.value)}
              >
                {cropSources.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                    {item.kind === 'video' ? '（首帧）' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="dys-form-field">
              <span>水平取景 {Math.round(focus.x * 100)}%</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={focus.x}
                disabled={busy}
                onChange={(event) => setFocus({ ...focus, x: event.currentTarget.valueAsNumber })}
              />
            </label>
            <label className="dys-form-field">
              <span>垂直取景 {Math.round(focus.y * 100)}%</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={focus.y}
                disabled={busy}
                onChange={(event) => setFocus({ ...focus, y: event.currentTarget.valueAsNumber })}
              />
            </label>
            {canBatch && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void generate(true)}
              >
                按当前画幅裁全组图片
              </Button>
            )}
          </div>
        </details>
      )}
      {!source && <p className="dys-muted">选择成片、图集或封面原图后可预览裁切。</p>}
      {generated.length > 0 && (
        <div className="dys-inline" role="status">
          <span className="dys-muted">已生成 {generated.length} 张裁图</span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => revealMedia(generated[0].id)}
          >
            打开裁图文件
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => update({ coverId: generated[0].id })}
          >
            设为通用封面
          </Button>
          {canBatch && generated.length === assets.length && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => update({ mediaIds: generated.map(({ id }) => id) })}
            >
              替换为裁后图集
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
