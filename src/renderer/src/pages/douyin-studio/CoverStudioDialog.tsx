import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  chooseLocalCoverTemplate,
  type CoverPlan,
  type CoverRecipe,
  type CoverTemplateId
} from '@shared/cover-studio'
import {
  distributionImagePresets,
  type DistributionImagePreset,
  type DistributionMedia,
  type DistributionMediaKind,
  type DistributionPlatform
} from '@shared/distribution'
import CoverFramePicker, { CoverSourcePicture } from './CoverFramePicker'
import { suggestCoverHighlights } from './cover-highlights'
import { coverTemplateNames, drawCover, prepareCoverTextures } from './cover-renderer'
import { errorText } from './studio-state'
import { createLatestFrameQueue, useCoverSourceImage } from './useCoverSourceImage'
import './cover-studio.css'

const presets: { id: DistributionImagePreset; label: string }[] = [
  { id: 'portrait', label: '3:4 竖版' },
  { id: 'story', label: '9:16 全屏竖版' },
  { id: 'landscape', label: '16:9 横版' },
  { id: 'bili', label: 'B站横版' }
]
const exampleTitle = '为什么越忙，越要做减法？'
const exampleSubtitle = '3 个步骤，找回工作节奏'
type RenderedCover = { preset: DistributionImagePreset; media: DistributionMedia }
type CoverArtProps = Parameters<typeof drawCover>[1]
const mediaTemplates: CoverTemplateId[] = [
  'dossier',
  'collage',
  'editorial',
  'portrait',
  'notes',
  'signal'
]
const textTemplates: CoverTemplateId[] = [
  'editorial',
  'portrait',
  'notes',
  'signal',
  'dossier',
  'collage'
]

function CoverArt(props: CoverArtProps): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [renderError, setRenderError] = useState('')
  const { title, subtitle, template, preset, image, scale, highlights, focus } = props
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await Promise.all([document.fonts.ready, prepareCoverTextures()])
        if (cancelled || !canvas.current) return
        drawCover(canvas.current, {
          title,
          subtitle,
          template,
          preset,
          image,
          scale,
          highlights,
          focus
        })
        setRenderError('')
      } catch (failure) {
        if (!cancelled) setRenderError(errorText(failure))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [title, subtitle, template, preset, image, scale, highlights, focus])
  const { width, height } = distributionImagePresets[preset]
  return (
    <>
      <canvas
        ref={canvas}
        aria-hidden="true"
        hidden={!!renderError}
        style={{ aspectRatio: width + '/' + height }}
      />
      {renderError && <span className="cover-studio-canvas-error">{renderError}</span>}
    </>
  )
}

export default function CoverStudioDialog({
  brandId,
  recipe,
  initialTitle,
  initialSourceId,
  draftBody,
  media,
  selected,
  close,
  change,
  pickSource,
  apply
}: {
  brandId: string
  recipe?: CoverRecipe
  initialTitle: string
  initialSourceId: string | null
  draftBody: string
  media: DistributionMedia[]
  selected: readonly DistributionPlatform[]
  close(): void
  change(recipe: CoverRecipe): void
  pickSource(kind: DistributionMediaKind): Promise<DistributionMedia | undefined>
  apply(
    value: CoverRecipe,
    ids: Record<DistributionImagePreset, string>,
    media: DistributionMedia[]
  ): Promise<void>
}): React.JSX.Element {
  const api = window.api.distribution
  const value = recipe ?? {
    title: [...initialTitle].slice(0, 1000).join(''),
    subtitle: '',
    template: 'auto',
    sourceId: initialSourceId
  }
  const { title, subtitle } = value
  const hasTitle = !!title.trim()
  const sourceId = value.sourceId
  const sourceItem = media.find(({ id }) => id === sourceId)
  const sourceAvailable = sourceItem?.available ?? false
  const sourceIsVideo = sourceItem?.kind === 'video'
  const frameTime = sourceIsVideo ? (value.frameTimeMs ?? 0) : undefined
  const [preset, setPreset] = useState<DistributionImagePreset>('portrait')
  const [sourceAttempt, setSourceAttempt] = useState(0)
  const [frameAttempt, setFrameAttempt] = useState(0)
  const [frameQueue] = useState(createLatestFrameQueue)
  const [candidate, setCandidate] = useState<{ sourceId: string; time: number } | null>(null)
  const [plan, setPlan] = useState<{ key: string; result: CoverPlan } | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [finished, setFinished] = useState<RenderedCover[] | null>(null)
  const lastCoverId =
    finished?.find((file) => file.preset === preset)?.media.id ?? recipe?.lastCoverId
  const canReveal = media.some((item) => item.id === lastCoverId && item.available)
  const operation = useRef(false)
  const mounted = useRef(false)
  const exported = useRef<{ key: string; files: RenderedCover[] } | null>(null)
  const opener = useRef(document.activeElement)
  const candidateTime =
    (candidate && candidate.sourceId === sourceId ? candidate.time : frameTime) ?? 0
  const unconfirmed = sourceIsVideo && candidateTime !== frameTime
  const sourceKey = JSON.stringify([brandId, sourceId, frameTime, sourceAvailable, sourceAttempt])
  const suggestedHighlights = useMemo(
    () => suggestCoverHighlights(draftBody, title, subtitle),
    [draftBody, title, subtitle]
  )
  const enteredHighlights = value.highlights ?? suggestedHighlights
  const highlights = useMemo(() => {
    const comparison = (text: string): string => text.replace(/[\s。！？!?；;]+/gu, '')
    const used = new Set([comparison(title), comparison(subtitle)])
    return enteredHighlights.filter((line) => {
      const key = comparison(line)
      if (!key || used.has(key)) return false
      used.add(key)
      return true
    })
  }, [enteredHighlights, title, subtitle])
  const planKey = JSON.stringify([title, subtitle, sourceId, frameTime, highlights])
  const useModel = value.template === 'auto' && !!value.useModel
  const currentPlan = useModel && plan?.key === planKey ? plan.result : null
  const template =
    value.template === 'auto'
      ? (currentPlan?.template ?? chooseLocalCoverTemplate(title, subtitle, !!sourceId))
      : value.template
  const reading = useCoverSourceImage(brandId, sourceAvailable ? sourceId : null, frameTime, {
    attempt: sourceAttempt
  })
  const framePreview = useCoverSourceImage(
    brandId,
    sourceAvailable && sourceIsVideo ? sourceId : null,
    candidateTime,
    { preview: true, attempt: frameAttempt, frameQueue }
  )
  const image = reading.image
  const sourceError = sourceId
    ? !sourceAvailable
      ? '找不到这份配图，请重新选择素材。'
      : reading.error
    : ''
  const sourceLoading = !!sourceId && !image && !sourceError
  const { width, height } = distributionImagePresets[preset]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function run(message: string, task: () => Promise<void>): Promise<void> {
    if (operation.current) return
    operation.current = true
    setPending(true)
    setError('')
    setStatus(message)
    try {
      await task()
    } catch (failure) {
      if (mounted.current) {
        setError(errorText(failure))
        setStatus('')
      }
    } finally {
      operation.current = false
      if (mounted.current) setPending(false)
    }
  }

  function edit(fields: Partial<CoverRecipe>, keepPlan = false): void {
    if (!keepPlan) setPlan(null)
    setFinished(null)
    exported.current = null
    setStatus('')
    setError('')
    change({ ...value, ...fields })
  }

  function selectSource(id: string | null): void {
    if (id === sourceId) return
    setCandidate(null)
    edit({ sourceId: id, frameTimeMs: undefined, focus: undefined })
  }

  async function requestPlan(): Promise<CoverPlan> {
    let result: CoverPlan
    try {
      result = await api.planCover({ brandId, title, subtitle, hasSource: !!sourceId })
    } catch {
      result = {
        template: chooseLocalCoverTemplate(title, subtitle, !!sourceId),
        via: 'local',
        reason: '无法连接模型，已使用本机规则选款。'
      }
    }
    if (mounted.current) setPlan({ key: planKey, result })
    return result
  }

  function generate(): void {
    if (!hasTitle || !canPreview || finished) return
    const needsPlan = useModel && !currentPlan
    void run(needsPlan ? '模型正在选款…' : '正在生成四张封面…', async () => {
      const result = needsPlan ? await requestPlan() : currentPlan
      if (!mounted.current) return
      const outputTemplate = result?.template ?? template
      const templateName = coverTemplateNames[outputTemplate]
      setStatus(`正在生成四张封面 · ${templateName}`)
      const key = JSON.stringify([
        title,
        subtitle,
        outputTemplate,
        sourceKey,
        highlights,
        value.focus
      ])
      const existing = exported.current?.key === key ? exported.current.files : null
      if (!existing) await Promise.all([document.fonts.ready, prepareCoverTextures()])
      if (!mounted.current) return
      const files =
        existing ??
        (await api.saveCovers({
          brandId,
          title,
          images: presets.map(({ id: preset }) => {
            const canvas = document.createElement('canvas')
            drawCover(canvas, {
              title,
              subtitle,
              template: outputTemplate,
              preset,
              image,
              highlights,
              focus: value.focus
            })
            return { preset, dataUrl: canvas.toDataURL('image/jpeg', 0.94) }
          })
        }))
      if (!mounted.current) return
      const idFor = (preset: DistributionImagePreset): string => {
        const coverId = files.find((file) => file.preset === preset)?.media.id
        if (!coverId) throw new Error('四种尺寸尚未全部生成，请重试。')
        return coverId
      }
      const ids = {
        portrait: idFor('portrait'),
        story: idFor('story'),
        landscape: idFor('landscape'),
        bili: idFor('bili')
      }
      exported.current = { key, files }
      setStatus('正在保存当前稿件的封面…')
      await apply(
        { ...value, highlights, lastCoverId: ids.landscape },
        ids,
        files.map(({ media }) => media)
      )
      if (!mounted.current) return
      setFinished(files)
      setStatus(
        selected.length
          ? `已生成 4 张封面，并应用到 ${selected.length} 个已选平台 · ${templateName}。`
          : `已将 4 张封面保存到本机 · ${templateName}。`
      )
    })
  }

  const examples = !hasTitle
  const preview = {
    title: examples ? exampleTitle : title,
    subtitle: examples && !subtitle.trim() ? exampleSubtitle : subtitle,
    preset,
    image,
    highlights,
    focus: value.focus
  }
  const canPreview = !sourceLoading && !sourceError && !unconfirmed
  const focusControl =
    template === 'dossier' && !!sourceId && canPreview
      ? {
          point: value.focus,
          disabled: pending,
          change: (focus?: CoverRecipe['focus']) => edit({ focus }, true)
        }
      : undefined
  const closeIfIdle = (): void => {
    if (!operation.current) close()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeIfIdle()
      }}
    >
      <DialogContent
        className="cover-studio"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (opener.current instanceof HTMLElement && opener.current.isConnected) {
            event.preventDefault()
            opener.current.focus()
          }
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="cover-studio-header">
          <DialogTitle>制作封面</DialogTitle>
          <DialogDescription>一次生成四种画幅，应用到当前稿件中已勾选的平台。</DialogDescription>
        </DialogHeader>
        <div className="cover-studio-body">
          <section className="cover-source" aria-label="入稿选帧">
            <div className="cover-source-bar">
              <strong>入稿选帧</strong>
              <label>
                配图素材
                <select
                  value={sourceId ?? ''}
                  disabled={pending}
                  onChange={(event) => selectSource(event.target.value || null)}
                >
                  <option value="">无配图 · 纯排版</option>
                  {sourceId && !sourceAvailable && <option value={sourceId}>当前配图不可用</option>}
                  {media
                    .filter(({ available }) => available)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.kind === 'video' ? '（视频）' : ''}
                      </option>
                    ))}
                </select>
              </label>
              {(['video', 'image'] as const).map((kind) => (
                <Button
                  key={kind}
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    void run('正在选择素材…', async () => {
                      const file = await pickSource(kind)
                      if (!mounted.current) return
                      if (file && file.id !== sourceId) selectSource(file.id)
                      else setStatus('')
                    })
                  }
                >
                  {kind === 'video' ? '选择本机视频' : '选择本机照片'}
                </Button>
              ))}
            </div>
            {sourceIsVideo && sourceId && sourceAvailable ? (
              <CoverFramePicker
                key={sourceId}
                brandId={brandId}
                mediaId={sourceId}
                confirmedTime={frameTime ?? 0}
                time={candidateTime}
                disabled={pending}
                frame={framePreview}
                frameQueue={frameQueue}
                focus={focusControl}
                retry={() => setFrameAttempt((attempt) => attempt + 1)}
                setTime={(time) => setCandidate({ sourceId, time })}
                confirm={(time) => {
                  if (time !== value.frameTimeMs) {
                    edit({ frameTimeMs: time, focus: time === frameTime ? value.focus : undefined })
                  }
                }}
              />
            ) : image ? (
              <div className="cover-frame-picture">
                <CoverSourcePicture image={image} focus={focusControl} />
              </div>
            ) : !sourceId ? (
              <p>可以先选视频或照片，也可以直接做纯文字封面。</p>
            ) : null}
            {sourceLoading && !unconfirmed && (
              <span role="status">正在读取封面使用的原始画面…</span>
            )}
            {sourceError && (
              <div className="cover-studio-error" role="alert">
                {sourceError}
                {sourceAvailable && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => setSourceAttempt((attempt) => attempt + 1)}
                  >
                    重新读取素材
                  </Button>
                )}
              </div>
            )}
          </section>
          <div className="cover-studio-editor">
            <section className="cover-studio-fields">
              <label>
                主标题
                <Textarea
                  aria-label="主标题"
                  rows={2}
                  value={value.title}
                  maxLength={1000}
                  disabled={pending}
                  onChange={(event) => edit({ title: event.target.value })}
                />
              </label>
              <label>
                副标题（选填）
                <Input
                  value={value.subtitle}
                  maxLength={1000}
                  disabled={pending}
                  onChange={(event) => edit({ subtitle: event.target.value })}
                />
              </label>
              <fieldset className="cover-studio-highlights">
                <legend>封面要点（选填）</legend>
                <p>
                  {template === 'dossier' || template === 'collage'
                    ? '按填写顺序排版，空白和重复内容会略过。'
                    : '当前模板仅排主副标题。圈重点和手账拼贴可展示要点。'}
                </p>
                {[0, 1, 2].map((index) => (
                  <label key={index}>
                    要点 {index + 1}
                    <Input
                      maxLength={80}
                      value={enteredHighlights[index] ?? ''}
                      disabled={pending}
                      onChange={(event) =>
                        edit({
                          highlights: Array.from({ length: 3 }, (_, i) =>
                            i === index ? event.target.value : (enteredHighlights[i] ?? '')
                          )
                        })
                      }
                    />
                  </label>
                ))}
                <div className="cover-frame-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending || !suggestedHighlights.length}
                    onClick={() => edit({ highlights: suggestedHighlights })}
                  >
                    从正文提取要点
                  </Button>
                  {enteredHighlights.some(Boolean) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => edit({ highlights: [] })}
                    >
                      清空要点
                    </Button>
                  )}
                </div>
              </fieldset>
              <div className="cover-studio-auto" role="group" aria-label="自动选款">
                <button
                  type="button"
                  aria-pressed={value.template === 'auto'}
                  disabled={pending}
                  onClick={() => {
                    if (value.template !== 'auto') edit({ template: 'auto' })
                  }}
                >
                  自动选
                </button>
                {value.template === 'auto' && (
                  <>
                    <label className="cover-studio-model">
                      <input
                        type="checkbox"
                        checked={useModel}
                        disabled={pending}
                        onChange={(event) => edit({ useModel: event.target.checked })}
                      />
                      使用已配置模型策划
                    </label>
                    {useModel ? (
                      <>
                        <p>仅发送主标题、副标题和有无配图。</p>
                        {currentPlan ? (
                          <p>{currentPlan.reason}</p>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pending || !hasTitle || !canPreview}
                            onClick={() =>
                              void run('模型正在选款…', async () => {
                                await requestPlan()
                                if (mounted.current) setStatus('')
                              })
                            }
                          >
                            预览模型选款
                          </Button>
                        )}
                      </>
                    ) : (
                      <p>按本机规则选款。</p>
                    )}
                  </>
                )}
              </div>
            </section>
            <section className="cover-studio-stage" aria-label="实时预览">
              <div className="cover-studio-stage-top">
                <strong>
                  {examples ? '示例预览' : '实时预览'} · {coverTemplateNames[template]}
                  {useModel && !currentPlan ? '（本机预演）' : ''}
                </strong>
                <span>
                  {width} × {height} px
                </span>
              </div>
              <div className="cover-studio-presets" role="group" aria-label="预览画幅">
                {presets.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === preset}
                    disabled={pending}
                    onClick={() => setPreset(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="cover-studio-preview" data-preset={preset}>
                {canPreview ? (
                  <CoverArt {...preview} template={template} scale={0.45} />
                ) : unconfirmed ? (
                  <p>使用这一帧后可预览封面。</p>
                ) : null}
              </div>
            </section>
          </div>
          <section className="cover-studio-templates" aria-label="封面模板">
            <div className="cover-studio-stage-top">
              <h3>选择模板</h3>
              <span>当前选用 · {coverTemplateNames[template]}</span>
            </div>
            <div className="cover-studio-grid" data-preset={preset}>
              {(sourceId ? mediaTemplates : textTemplates).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-label={coverTemplateNames[id]}
                  aria-pressed={value.template === id}
                  data-current={template === id}
                  disabled={pending}
                  onClick={() => edit({ template: id, useModel: false })}
                >
                  <div className="cover-studio-thumb">
                    {canPreview && <CoverArt {...preview} template={id} scale={0.24} />}
                    {template === id && <span className="cover-studio-current">✓ 当前选用</span>}
                  </div>
                  <strong>{coverTemplateNames[id]}</strong>
                </button>
              ))}
            </div>
          </section>
        </div>
        <footer className="cover-studio-footer">
          <div className="cover-studio-feedback">
            {error && (
              <p className="cover-studio-error" role="alert">
                {error}
              </p>
            )}
            <p role="status">
              {unconfirmed
                ? '请确认当前画面，或回到已确认画面。'
                : status || (!selected.length ? '当前没有勾选平台，封面将保存到本机。' : '')}
            </p>
          </div>
          <div className="cover-studio-actions">
            {canReveal && lastCoverId && (
              <Button
                variant="outline"
                className="cover-studio-secondary"
                size="sm"
                disabled={pending}
                onClick={() =>
                  void run('正在打开封面目录…', async () => {
                    await api.revealMedia({ brandId, mediaId: lastCoverId })
                    if (mounted.current) setStatus('已在资源管理器打开封面所在位置。')
                  })
                }
              >
                打开封面目录
              </Button>
            )}
            <Button
              variant="outline"
              className="cover-studio-secondary"
              size="sm"
              disabled={pending}
              onClick={closeIfIdle}
            >
              关闭
            </Button>
            <Button
              size="sm"
              className="cover-studio-submit"
              disabled={pending || !hasTitle || !canPreview || !!finished}
              onClick={generate}
            >
              {selected.length ? '生成并用于当前稿件' : '仅生成到本机'}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
