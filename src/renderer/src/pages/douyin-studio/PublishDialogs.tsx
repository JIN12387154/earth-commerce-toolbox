import { useEffect, useState } from 'react'
import type { AiCategory } from '@shared/aitoearn'
import { errorText } from './studio-state'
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
import type { DouyinPublishPreview } from '@shared/douyin-studio'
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
  const [categories,setCategories]=useState<AiCategory[]>([])
  const [categoryMessage,setCategoryMessage]=useState('')
  useEffect(()=>{
    if(value.platform!=='bilibili'||draft.kind!=='video')return
    let active=true
    setCategoryMessage('正在读取这个账号的分区…')
    void window.api.creatorAccounts.aiCategories(brandId).then(items=>{
      if(active){setCategories(items);setCategoryMessage(items.length?'':'当前账号没有可选分区。')}
    }).catch(e=>{if(active)setCategoryMessage(errorText(e))})
    return ()=>{active=false}
  },[brandId,value.platform,draft.kind])
  const visibleCoverId = target.coverId === undefined ? draft.coverId : target.coverId
  const assets = (target.mediaIds ?? draft.mediaIds).flatMap(
    (id) => media.find((item) => item.id === id) ?? []
  )
  const cover = media.find(({ id }) => id === visibleCoverId)
  const availableImages = media.filter(({ kind }) => kind === 'image')
  const platform = platformGuides[target.platform].name

  async function addFiles(kind: 'video' | 'image', coverOnly = false): Promise<void> {
    const files = await pick(kind)
    if (!files?.length) return
    setTarget((previous) =>
      coverOnly
        ? { ...previous, coverId: files[0].id }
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
          {target.platform === 'bilibili' && draft.kind === 'video' && (
            <label className="dys-form-field">
              <strong>稿件类型</strong>
              <select className="dys-select" aria-label="B站稿件类型" value={target.bilibiliCopyright ?? 1} disabled={busy} onChange={e=>setTarget({...target,bilibiliCopyright:e.target.value==='2'?2:1})}>
                <option value={1}>原创（平台默认）</option><option value={2}>转载</option>
              </select>
              {target.bilibiliCopyright===2 && <Input value={target.bilibiliSource||''} aria-label="转载来源" placeholder="填写原作品来源" maxLength={500} onChange={e=>setTarget({...target,bilibiliSource:e.target.value})}/>}
              <strong>B站分区</strong>
              <select className="dys-select" value={target.bilibiliCategory ?? ''} disabled={busy || !categories.length} onChange={event=>setTarget({...target,bilibiliCategory:event.target.value||undefined})}>
                <option value="">选择该账号的投稿分区</option>
                {target.bilibiliCategory && !categories.some(c=>c.id===target.bilibiliCategory) && <option value={target.bilibiliCategory}>{target.bilibiliCategory}（原稿分区）</option>}
                {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {categoryMessage && <span className="dys-muted" role="status">{categoryMessage}</span>}
            </label>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => save(target)}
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
