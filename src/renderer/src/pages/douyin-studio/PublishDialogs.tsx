import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type {
  DistributionDraftInput,
  DistributionJob,
  DistributionMedia,
  DistributionTarget
} from '@shared/distribution'
import type { DouyinPublishPreview, DouyinVisibility } from '@shared/douyin-studio'
import { platformGuides } from '@shared/platform-guides'
import { visibilityNames } from './distribution-form'
import { MediaList } from './PublishMaterials'

export function PlatformDraftDialog({
  brandId,
  value,
  draft,
  media,
  busy,
  close,
  save,
  pick,
  locate
}: {
  brandId: string
  value: DistributionTarget
  draft: DistributionDraftInput
  media: DistributionMedia[]
  busy: boolean
  close(): void
  save(target: DistributionTarget): void
  pick(kind: 'video' | 'image'): Promise<DistributionMedia[] | undefined>
  locate(id: string): void
}): React.JSX.Element {
  const [target, setTarget] = useState(value)
  const visibleCoverId = target.coverId === undefined ? draft.coverId : target.coverId
  const assets = (target.mediaIds ?? draft.mediaIds).flatMap(
    (id) => media.find((item) => item.id === id) ?? []
  )
  const cover = media.find(({ id }) => id === visibleCoverId)
  const availableImages = media.filter(({ kind }) => kind === 'image')
  const isDouyinVideo = target.platform === 'douyin' && draft.kind === 'video'
  const canUseCli = isDouyinVideo && !visibleCoverId
  const platform = platformGuides[target.platform].name

  async function addFiles(kind: 'video' | 'image', coverOnly = false): Promise<void> {
    const files = await pick(kind)
    if (!files?.length) return
    setTarget((previous) =>
      coverOnly
        ? { ...previous, coverId: files[0].id, mode: 'web' }
        : {
            ...previous,
            mediaIds:
              kind === 'video'
                ? [files[0].id]
                : [
                    ...new Set([
                      ...(previous.mediaIds ?? draft.mediaIds),
                      ...files.map(({ id }) => id)
                    ])
                  ]
          }
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{platform}的投稿设置</DialogTitle>
          <DialogDescription>
            可沿用通用稿，也可为这个平台单独调整文案、素材和封面。
          </DialogDescription>
        </DialogHeader>
        <div className="dys-stack">
          <label className="dys-inline">
            <input
              type="checkbox"
              checked={target.title === undefined}
              disabled={busy}
              onChange={(event) =>
                setTarget({ ...target, title: event.target.checked ? undefined : draft.title })
              }
            />
            <strong>使用通用标题</strong>
          </label>
          <Input
            aria-label={`${platform}标题`}
            value={target.title ?? draft.title}
            disabled={busy || target.title === undefined}
            onChange={(event) => setTarget({ ...target, title: event.target.value })}
          />
          <label className="dys-inline">
            <input
              type="checkbox"
              checked={target.body === undefined}
              disabled={busy}
              onChange={(event) =>
                setTarget({ ...target, body: event.target.checked ? undefined : draft.body })
              }
            />
            <strong>使用通用正文</strong>
          </label>
          <Textarea
            aria-label={`${platform}正文`}
            rows={3}
            value={target.body ?? draft.body}
            disabled={busy || target.body === undefined}
            onChange={(event) => setTarget({ ...target, body: event.target.value })}
          />
          <div className="dys-between">
            <label className="dys-inline">
              <input
                type="checkbox"
                checked={target.mediaIds === undefined}
                disabled={busy}
                onChange={(event) =>
                  setTarget({
                    ...target,
                    mediaIds: event.target.checked ? undefined : draft.mediaIds
                  })
                }
              />
              <strong>使用通用素材</strong>
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void addFiles(draft.kind === 'video' ? 'video' : 'image')}
            >
              选择该平台文件
            </Button>
          </div>
          <MediaList
            brandId={brandId}
            assets={assets}
            busy={busy}
            locate={locate}
            remove={
              target.mediaIds
                ? (id) =>
                    setTarget({
                      ...target,
                      mediaIds: target.mediaIds?.filter((asset) => asset !== id)
                    })
                : undefined
            }
            reorder={
              target.mediaIds && draft.kind === 'images'
                ? (id, direction) => {
                    const next = [...(target.mediaIds ?? [])]
                    const index = next.indexOf(id)
                    next.splice(index, 1)
                    next.splice(index + direction, 0, id)
                    setTarget({ ...target, mediaIds: next })
                  }
                : undefined
            }
          />
          <div className="dys-between">
            <label className="dys-form-field grow">
              <strong>该平台封面</strong>
              <select
                className="dys-select w-full"
                disabled={busy}
                value={target.coverId === undefined ? 'inherit' : (target.coverId ?? '')}
                onChange={(event) => {
                  const selected = event.target.value
                  setTarget({
                    ...target,
                    coverId: selected === 'inherit' ? undefined : selected || null
                  })
                }}
              >
                <option value="inherit">沿用通用封面</option>
                <option value="">由平台选择封面</option>
                {availableImages.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              className="self-end"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void addFiles('image', true)}
            >
              选择封面图片
            </Button>
          </div>
          {cover && !cover.available && (
            <MediaList brandId={brandId} assets={[cover]} busy={busy} locate={locate} />
          )}
          {isDouyinVideo && (
            <div className="dys-inline">
              <label className="dys-form-field">
                <strong>投稿方式</strong>
                <select
                  className="dys-select"
                  disabled={busy || !canUseCli}
                  value={canUseCli ? (target.mode ?? 'web') : 'web'}
                  onChange={(event) =>
                    setTarget({
                      ...target,
                      mode: event.target.value === 'douyin-cli' ? 'douyin-cli' : 'web'
                    })
                  }
                >
                  <option value="web">创作台网页</option>
                  <option value="douyin-cli">抖音官方 CLI</option>
                </select>
              </label>
              {canUseCli && target.mode === 'douyin-cli' && (
                <label className="dys-form-field">
                  <strong>可见范围</strong>
                  <select
                    className="dys-select"
                    disabled={busy}
                    value={target.visibility ?? 1}
                    onChange={(event) =>
                      setTarget({
                        ...target,
                        visibility: Number(event.target.value) as DouyinVisibility
                      })
                    }
                  >
                    <option value={1}>仅自己</option>
                    <option value={0}>公开</option>
                    <option value={2}>好友</option>
                  </select>
                </label>
              )}
              {!canUseCli && (
                <p className="dys-muted">已使用自选封面，请在创作台上传封面并确认可见范围。</p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => save(canUseCli ? target : { ...target, mode: 'web' })}
          >
            保存平台设置
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CliConfirmDialog({
  preview,
  busy,
  canSubmit,
  close,
  submit
}: {
  preview: DouyinPublishPreview
  busy: boolean
  canSubmit: boolean
  close(): void
  submit(): void
}): React.JSX.Element {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>确认提交到抖音官方接口</DialogTitle>
          <DialogDescription>
            确认后会提交这条成片。平台可能继续审核，可见范围以此处确认值为准。
          </DialogDescription>
        </DialogHeader>
        <div className="dys-stack">
          {preview.file.thumbnail && (
            <img
              src={preview.file.thumbnail}
              alt="本机成片预览"
              className="max-h-44 object-contain"
            />
          )}
          <dl className="dys-details">
            <div>
              <dt>授权账号</dt>
              <dd>{preview.account}</dd>
            </div>
            <div>
              <dt>本机成片</dt>
              <dd>{preview.file.fileName}</dd>
            </div>
            <div>
              <dt>投稿标题</dt>
              <dd>{preview.title}</dd>
            </div>
            <div>
              <dt>可见范围</dt>
              <dd>{visibilityNames[preview.visibility]}</dd>
            </div>
          </dl>
          {!canSubmit && (
            <p role="alert" className="dys-error">
              抖音授权已变更，请关闭后重新核对。
            </p>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            稍后处理
          </Button>
          <Button size="sm" disabled={busy || !canSubmit} onClick={submit}>
            确认提交抖音
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RecordDialog({
  job,
  busy,
  close,
  save
}: {
  job: DistributionJob
  busy: boolean
  close(): void
  save(input: {
    state: 'submitted' | 'failed' | 'unknown'
    workId: string
    url: string
    message: string
  }): void
}): React.JSX.Element {
  const [state, setState] = useState<'submitted' | 'failed' | 'unknown'>('submitted')
  const [workId, setWorkId] = useState('')
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState('')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>登记{platformGuides[job.platform].name}投稿结果</DialogTitle>
          <DialogDescription>
            按你在平台实际看到的结果填写。这条记录会标明由本人登记。
          </DialogDescription>
        </DialogHeader>
        <form
          className="dys-stack"
          onSubmit={(event) => {
            event.preventDefault()
            save({ state, workId, url, message })
          }}
        >
          <label className="dys-form-field">
            <strong>结果</strong>
            <select
              className="dys-select"
              value={state}
              disabled={busy}
              onChange={(event) => setState(event.target.value as typeof state)}
            >
              <option value="submitted">已确认发布</option>
              <option value="unknown">需要核对</option>
              {job.mode === 'web' && <option value="failed">投稿失败</option>}
            </select>
          </label>
          <label className="dys-form-field">
            <strong>作品链接（选填）</strong>
            <Input
              type="url"
              value={url}
              disabled={busy}
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <label className="dys-form-field">
            <strong>作品 ID（选填）</strong>
            <Input
              value={workId}
              disabled={busy}
              onChange={(event) => setWorkId(event.target.value)}
            />
          </label>
          <label className="dys-form-field">
            <strong>备注（选填）</strong>
            <Textarea
              rows={2}
              value={message}
              disabled={busy}
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
          <DialogFooter>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={close}>
              取消
            </Button>
            <Button size="sm" disabled={busy}>
              保存本人登记
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
