import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  distributionPlatforms,
  type DistributionDraftInput,
  type DistributionHandoff,
  type DistributionImagePreset,
  type DistributionJob,
  type DistributionMedia,
  type DistributionMediaKind,
  type DistributionPlatform
} from '@shared/distribution'
import type { DouyinPublishPreview } from '@shared/douyin-studio'
import { platformGuides, rulesCheckedOn } from '@shared/platform-guides'
import type { PublishContext } from './DouyinStudioPage'
import {
  applyGeneratedCovers,
  describeJob,
  draftInput,
  freshDraft,
  platformMarks,
  targetFor,
  updateTarget,
  validateTarget
} from './distribution-form'
import { CliConfirmDialog, PlatformDraftDialog, RecordDialog } from './PublishDialogs'
import PublishMaterials, { MediaList } from './PublishMaterials'
import CoverStudioDialog from './CoverStudioDialog'
import { dateText, errorText } from './studio-state'
import { useDistributionDrafts } from './useDistributionDrafts'

type PlannedTarget = {
  platform: DistributionPlatform
  mode: DistributionJob['mode']
  problem: string
}
type JobActivity = Partial<Record<DistributionPlatform, string>>

export default function PublishPage(): React.JSX.Element {
  const { brand, account, accountStatus, interactionLocked, onDistributionBusy } =
    useOutletContext<PublishContext>()
  const api = window.api.distribution
  const brandId = brand.id
  const { draft, drafts, saveState, working, initialize, select, change, persist } =
    useDistributionDrafts(brandId)
  const [media, setMedia] = useState<DistributionMedia[]>([])
  const [jobs, setJobs] = useState<DistributionJob[]>([])
  const [handoffs, setHandoffs] = useState<Record<string, DistributionHandoff>>({})
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [coverStudio, setCoverStudio] = useState<string | null>(null)
  const [editing, setEditing] = useState<DistributionPlatform | null>(null)
  const [recording, setRecording] = useState<DistributionJob | null>(null)
  const [confirmTargets, setConfirmTargets] = useState<DistributionPlatform[] | null>(null)
  const [preview, setPreview] = useState<{
    jobId: string
    accountKey: string
    value: DouyinPublishPreview
  } | null>(null)
  const [activity, setActivity] = useState<JobActivity>({})
  const [jobErrors, setJobErrors] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<DistributionPlatform[]>(distributionPlatforms.slice())
  const lock = useRef(false)
  const accountRef = useRef(account)
  const mounted = useRef(false)
  const locked = busy || interactionLocked
  const draftScope = JSON.stringify([brandId, draft.id, draft.kind])
  const latest = jobs.filter(({ draftId }) => draftId === draft.id)
  const statusByPlatform = Object.fromEntries(
    distributionPlatforms.map((platform) => [
      platform,
      latest.find((job) => job.platform === platform)
    ])
  ) as Partial<Record<DistributionPlatform, DistributionJob>>

  useEffect(() => {
    accountRef.current = account
  }, [account])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    const data = await api.list({ brandId })
    if (!mounted.current) return
    initialize(data.drafts)
    setMedia(data.media)
    setJobs([...data.jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
    setLoaded(true)
    setLoadError('')
  }, [api, brandId, initialize])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh().catch((failure) => {
        if (mounted.current) setLoadError(errorText(failure))
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  function updateMedia(files: DistributionMedia[]): void {
    setMedia((previous) => {
      const collection = new Map(previous.map((item) => [item.id, item]))
      for (const item of files) collection.set(item.id, item)
      return [...collection.values()]
    })
  }

  async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (lock.current || interactionLocked) return
    lock.current = true
    setBusy(true)
    onDistributionBusy(true)
    setError('')
    try {
      return await action()
    } catch (failure) {
      if (mounted.current) setError(errorText(failure))
      return undefined
    } finally {
      lock.current = false
      onDistributionBusy(false)
      if (mounted.current) setBusy(false)
    }
  }

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem(`earth:distribution:checks:${brandId}:${draft.id}`) ?? 'null'
      )
      setSelected(
        Array.isArray(saved)
          ? distributionPlatforms.filter((platform) => saved.includes(platform))
          : distributionPlatforms.slice()
      )
    } catch {
      setSelected(distributionPlatforms.slice())
    }
    setActivity({})
  }, [brandId, draft.id])

  function selectPlatform(platform: DistributionPlatform, add: boolean): void {
    const next = add
      ? [...new Set([...selected, platform])]
      : selected.filter((item) => item !== platform)
    setSelected(next)
    try {
      localStorage.setItem(`earth:distribution:checks:${brandId}:${draft.id}`, JSON.stringify(next))
    } catch {
      /* retain this session's selection */
    }
  }

  function saveJob(job: DistributionJob): void {
    if (!mounted.current) return
    setJobs((previous) =>
      [job, ...previous.filter(({ id }) => id !== job.id)].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      )
    )
  }

  function setTargetStatus(platform: DistributionPlatform, message: string): void {
    if (mounted.current) setActivity((previous) => ({ ...previous, [platform]: message }))
  }

  function setJobError(job: DistributionJob, message: string): void {
    if (mounted.current) setJobErrors((previous) => ({ ...previous, [job.id]: message }))
    if (job.draftId === working.current.id) setTargetStatus(job.platform, message)
  }

  async function pickFiles(
    kind: DistributionMediaKind,
    replaceId?: string
  ): Promise<DistributionMedia[]> {
    const files = await api.pickMedia({ brandId, kind, replaceId })
    if (mounted.current) updateMedia(files)
    return files
  }

  function pickCommon(kind: 'asset' | 'cover'): void {
    void run(async () => {
      const current = working.current
      const files = await pickFiles(
        kind === 'cover' || current.kind === 'images' ? 'image' : 'video'
      )
      if (!files.length || !mounted.current) return
      if (kind === 'cover') change({ ...current, coverId: files[0].id })
      else if (current.kind === 'video') change({ ...current, mediaIds: [files[0].id] })
      else {
        const mediaIds = [...new Set([...current.mediaIds, ...files.map(({ id }) => id)])]
        if (mediaIds.length > 30) throw new Error('一份图文稿最多 30 张图片，请缩小选择范围。')
        change({ ...current, mediaIds })
      }
    })
  }

  function locate(id: string): void {
    const asset = media.find((item) => item.id === id)
    if (asset) void run(() => pickFiles(asset.kind, id))
  }

  function switchKind(kind: DistributionDraftInput['kind']): void {
    if (kind === draft.kind) return
    const meaningful =
      draft.title.trim() ||
      draft.body.trim() ||
      draft.mediaIds.length ||
      draft.coverId ||
      draft.coverRecipe ||
      draft.targets.some(
        ({ title, body, mediaIds, coverId }) => title || body || mediaIds?.length || coverId
      )
    const base = freshDraft(kind)
    if (meaningful) {
      const other = drafts.find((saved) => saved.kind === kind)
      if (other) select(draftInput(other))
      else select(base)
    } else select({ ...base, id: draft.id })
  }

  function modify(changeFields: Partial<DistributionDraftInput>): void {
    change({ ...working.current, ...changeFields })
  }

  function plan(platform: DistributionPlatform): PlannedTarget {
    const target = targetFor(draft, platform, !!account)
    const oldJob = statusByPlatform[platform]
    let problem = validateTarget(draft, platform, media)
    if (
      !problem &&
      !account &&
      accountStatus === '正在检查授权' &&
      targetFor(draft, platform).mode === 'douyin-cli'
    ) {
      problem = '正在读取抖音官方授权，可稍后继续这项'
    }
    if (oldJob?.state === 'submitted') problem = '这份稿已在该平台登记或获受理，可新建稿件后再投稿'
    if (oldJob?.state === 'unknown' || oldJob?.state === 'submitting')
      problem = '须先在平台核对原任务，避免重复投稿'
    if (
      !problem &&
      target.mode === 'douyin-cli' &&
      [
        ...[target.title ?? draft.title, target.body ?? draft.body]
          .map((part) => part.trim())
          .filter(Boolean)
          .join('\n\n')
      ].length > 1000
    ) {
      problem = '抖音 CLI 标题与正文合计最多 1000 字，请调整或改用网页'
    }
    return { platform, mode: target.mode ?? 'web', problem }
  }

  async function openJob(job: DistributionJob): Promise<void> {
    const prepared = await api.openWeb({ brandId, jobId: job.id })
    if (mounted.current) setHandoffs((previous) => ({ ...previous, [job.id]: prepared }))
    saveJob(prepared.job)
    setJobError(job, '')
  }

  async function inspectJob(job: DistributionJob): Promise<void> {
    const current = accountRef.current
    if (!current) throw new Error('请在当前行业档案扫码授权抖音，完成后继续核对。')
    const value = await api.previewDouyin({ brandId, jobId: job.id })
    const caption = [job.title, job.body].filter(Boolean).join('\n\n')
    if (
      !value.ticket ||
      !value.account?.trim() ||
      (current.label && current.label !== value.account) ||
      value.title !== caption ||
      job.visibility !== value.visibility ||
      accountRef.current?.accountKey !== current.accountKey
    ) {
      throw new Error('抖音账号、文案或可见范围与当前任务不一致，请重新核对。')
    }
    if (mounted.current) setPreview({ jobId: job.id, accountKey: current.accountKey, value })
    setJobError(job, '')
  }

  async function start(plans: PlannedTarget[]): Promise<void> {
    setConfirmTargets(null)
    const usable = plans.filter(({ problem }) => !problem)
    for (const item of plans) setTargetStatus(item.platform, item.problem)
    const current = working.current
    const douyin = usable.find(({ platform }) => platform === 'douyin')
    const availableTargets = distributionPlatforms.map(
      (platform) => current.targets.find((item) => item.platform === platform) ?? { platform }
    )
    const executionDraft = {
      ...current,
      targets: availableTargets.map((target) =>
        target.platform === 'douyin' && douyin ? { ...target, mode: douyin.mode } : target
      )
    }
    await persist(current)
    let cli: DistributionJob | undefined
    try {
      await Promise.all(
        usable.map(async ({ platform }) => {
          let queued: DistributionJob | undefined
          try {
            const [job] = await api.enqueue({
              brandId,
              draft: executionDraft,
              platforms: [platform]
            })
            if (!job) throw new Error('未生成该平台任务，请重试。')
            queued = job
            saveJob(job)
            if (['submitted', 'unknown', 'submitting'].includes(job.state)) return
            if (job.mode === 'web') await openJob(job)
            else cli = job
          } catch (failure) {
            if (queued) setJobError(queued, errorText(failure))
            else setTargetStatus(platform, errorText(failure))
          }
        })
      )
    } finally {
      // The queue stores its execution snapshot. Keep the chosen mode on the editable draft.
      if (JSON.stringify(executionDraft.targets) !== JSON.stringify(current.targets))
        await persist(current)
    }
    if (cli) {
      try {
        await inspectJob(cli)
      } catch (failure) {
        setJobError(cli, errorText(failure))
      }
    }
    await refresh().catch((failure) => {
      if (mounted.current) setError(errorText(failure))
    })
  }

  function retry(job: DistributionJob): void {
    void run(async () => {
      try {
        if (job.mode === 'web') await openJob(job)
        else await inspectJob(job)
      } catch (failure) {
        setJobError(job, errorText(failure))
        await refresh().catch(() => undefined)
      }
    })
  }

  const shownPlans = (confirmTargets ?? []).map(plan)
  const allPlans = distributionPlatforms.map(plan)
  const direct = allPlans.filter(({ mode }) => mode === 'douyin-cli')
  const web = allPlans.filter(({ mode }) => mode === 'web')

  function renderTarget({ platform, mode }: PlannedTarget): React.JSX.Element {
    const name = platformGuides[platform].name
    const job = statusByPlatform[platform]
    const status = describeJob(job)
    const official = mode === 'douyin-cli'
    const complete = job?.state === 'submitted'
    return (
      <article key={platform} className={`dys-target ${official ? 'dys-target-official' : ''}`}>
        <input
          type="checkbox"
          aria-label={`本批选择${name}`}
          checked={selected.includes(platform)}
          disabled={locked}
          onChange={(event) => selectPlatform(platform, event.target.checked)}
        />
        <div className="dys-target-identity">
          <span className={`dys-platform-mark is-${platform}`} aria-hidden="true">
            {platformMarks[platform]}
          </span>
          <div className="min-w-0">
            <strong className="dys-truncate">
              {name}
              {platform === 'douyin' ? ` · ${draft.kind === 'video' ? '视频' : '图集'}` : ''}
            </strong>
            {brand.labels[platform] && (
              <span className="dys-muted dys-truncate" title={brand.labels[platform]}>
                {brand.labels[platform]}
              </span>
            )}
          </div>
        </div>
        <div className="dys-target-summary">
          <div className="dys-inline">
            <span className={`dys-publish-chip ${status.tone}`}>{status.text}</span>
            {official && <span className="dys-publish-chip green">{accountStatus}</span>}
          </div>
          <p
            className={activity[platform] ? 'dys-error' : 'dys-muted'}
            aria-live={activity[platform] ? 'polite' : undefined}
          >
            {activity[platform] ||
              job?.message ||
              (official
                ? '核对授权账号、文案和可见范围后提交'
                : platform === 'douyin' && draft.kind === 'video' && !account
                  ? '抖音 CLI 未取得当前授权，可继续使用创作台'
                  : '打开当前行业的创作台，上传后本人登记')}
          </p>
        </div>
        <div className="dys-target-actions">
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => setEditing(platform)}
          >
            设置
          </Button>
          {job?.mode === 'web' && job.state === 'handed_off' && (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => setRecording(job)}>
              本人登记
            </Button>
          )}
          {!complete && (!job || !['unknown', 'submitting'].includes(job.state)) && (
            <Button
              size="sm"
              variant={official ? 'default' : 'outline'}
              disabled={locked}
              onClick={() => setConfirmTargets([platform])}
            >
              {official ? '核对并提交' : job?.state === 'handed_off' ? '再打开' : '打开创作台'}
            </Button>
          )}
        </div>
      </article>
    )
  }

  if (!loaded)
    return (
      <section className="dys-card dys-empty" role={loadError ? 'alert' : 'status'}>
        <strong>{loadError || '正在恢复当前行业的投稿草稿…'}</strong>
        {loadError && (
          <Button
            variant="outline"
            onClick={() => void refresh().catch((failure) => setLoadError(errorText(failure)))}
          >
            重新读取
          </Button>
        )}
      </section>
    )

  return (
    <>
      <div className="dys-publish-toolbar dys-between">
        <div className="dys-inline">
          <label className="dys-inline">
            <strong>当前稿件</strong>
            <select
              className="dys-select"
              value={draft.id}
              disabled={locked}
              onChange={(event) => {
                const saved = drafts.find(({ id }) => id === event.target.value)
                if (saved) select(draftInput(saved))
              }}
            >
              {!drafts.some(({ id }) => id === draft.id) && (
                <option value={draft.id}>新稿件</option>
              )}
              {drafts.map((saved) => (
                <option value={saved.id} key={saved.id}>
                  {saved.title || '未命名'} · {saved.kind === 'images' ? '图文' : '视频'}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => select(freshDraft(draft.kind))}
          >
            新建稿件
          </Button>
        </div>
        <div className="dys-inline dys-muted">
          <span>当前档案 {brand.name}</span>
          {saveState && <span role="status">{saveState}</span>}
        </div>
      </div>
      {error && (
        <p className="dys-card dys-error" role="alert">
          {error}
        </p>
      )}
      <div className="dys-publish-grid">
        <PublishMaterials
          key={draft.id}
          brandId={brandId}
          draft={draft}
          media={media}
          busy={locked}
          update={modify}
          switchKind={switchKind}
          pick={pickCommon}
          openCoverStudio={() => setCoverStudio(draftScope)}
          locate={locate}
          crop={(mediaIds: string[], preset: DistributionImagePreset, focus) =>
            run(async () => {
              const generated = await api.generateImages({ brandId, mediaIds, preset, focus })
              if (mounted.current) updateMedia(generated)
              return generated
            })
          }
          revealMedia={(mediaId) => void run(() => api.revealMedia({ brandId, mediaId }))}
        />
        <section className="dys-card dys-targets">
          <div className="dys-between">
            <div className="dys-inline">
              <h2>目标平台与投稿方式</h2>
              <span className="dys-publish-chip blue">已选 {selected.length} 平台</span>
            </div>
            <Button size="sm" variant="outline" disabled={locked} onClick={() => void run(refresh)}>
              检查素材与队列
            </Button>
          </div>
          <div className="dys-between">
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() =>
                void run(async () => {
                  await persist(working.current)
                  toast.success('投稿草稿已保存')
                })
              }
            >
              保存草稿
            </Button>
            <Button
              size="sm"
              disabled={locked || !selected.length}
              onClick={() => setConfirmTargets(selected)}
            >
              开始本批投稿（{selected.length} 平台）
            </Button>
          </div>
          {direct.length > 0 && (
            <section className="dys-stack">
              <div className="dys-between dys-target-group">
                <h3>官方直投 · 核对后提交</h3>
                <span className="dys-muted">仅抖音视频</span>
              </div>
              {direct.map(renderTarget)}
            </section>
          )}
          <section className="dys-stack">
            <div className="dys-between dys-target-group is-web">
              <h3>创作台投稿 · 在平台完成</h3>
              <span className="dys-muted">网页打开后由本人发布</span>
            </div>
            {web.map(renderTarget)}
          </section>
          <p className="dys-publish-legend">
            打开网页后仍需在平台发布。进度以对应平台回执或本人登记为准。
          </p>
          <details className="dys-publish-details">
            <summary>五平台投稿规则与官方来源</summary>
            <p className="dys-muted">
              规则核对于 {rulesCheckedOn}。实际限制以当前账号的投稿页面为准。
            </p>
            {distributionPlatforms.map((platform) => {
              const guide = platformGuides[platform]
              return (
                <div key={platform} className="dys-platform-guide">
                  <strong>{guide.name}</strong>
                  <p>{draft.kind === 'video' ? guide.video : guide.images}</p>
                  <p>{guide.cover}</p>
                  <div className="dys-inline">
                    {guide.sources.map(({ label, url }) => (
                      <a className="dys-link" href={url} target="_blank" rel="noreferrer" key={url}>
                        {label}
                      </a>
                    ))}
                  </div>
                </div>
              )
            })}
          </details>
        </section>
      </div>
      <section className="dys-card">
        <div className="dys-between">
          <h2>投稿任务与恢复</h2>
          <label className="dys-inline">
            <input
              type="checkbox"
              checked={onlyOpen}
              onChange={(event) => setOnlyOpen(event.target.checked)}
            />
            仅看未完成
          </label>
        </div>
        {!jobs.length && <p className="dys-muted">当前档案还没有投稿任务。</p>}
        {jobs
          .filter((job) => !onlyOpen || job.state !== 'submitted')
          .map((job) => (
            <section className="dys-history-item" key={job.id}>
              <div className="dys-between">
                <div className="dys-inline">
                  <strong>
                    {platformGuides[job.platform].name} · {job.title}
                  </strong>
                  <span className={`dys-publish-chip ${describeJob(job).tone}`}>
                    {describeJob(job).text}
                  </span>
                </div>
                <span className="dys-muted">{dateText(job.updatedAt)}</span>
              </div>
              <p className="dys-muted">{job.receipt?.message || job.message}</p>
              {jobErrors[job.id] && (
                <p className="dys-error" role="status">
                  {jobErrors[job.id]}
                </p>
              )}
              {job.receipt && (
                <div className="dys-inline dys-muted">
                  <span>
                    {job.receipt.source === 'platform' ? '官方回执' : '本人登记'} ·{' '}
                    {dateText(job.receipt.recordedAt)}
                  </span>
                  {job.receipt.workId && <span>作品 ID {job.receipt.workId}</span>}
                  {job.receipt.url && /^https:\/\//i.test(job.receipt.url) && (
                    <a className="dys-link" href={job.receipt.url} target="_blank" rel="noreferrer">
                      作品链接
                    </a>
                  )}
                </div>
              )}
              {job.state !== 'submitted' && (
                <MediaList
                  brandId={brandId}
                  assets={[...new Set([...job.mediaIds, job.coverId])].flatMap((id) =>
                    media.filter((item) => item.id === id && !item.available)
                  )}
                  busy={locked}
                  locate={locate}
                />
              )}
              <div className="dys-inline">
                {['queued', 'handed_off', 'failed'].includes(job.state) && (
                  <Button size="sm" variant="outline" disabled={locked} onClick={() => retry(job)}>
                    {job.mode === 'web' ? '继续打开创作台' : '重新核对抖音'}
                  </Button>
                )}
                {job.state === 'unknown' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() =>
                      void run(() =>
                        window.api.creatorAccounts.open({
                          brandId,
                          platform: job.platform,
                          mode: 'account'
                        })
                      )
                    }
                  >
                    打开创作台核对
                  </Button>
                )}
                {(job.state === 'unknown' ||
                  (job.mode === 'web' && ['handed_off', 'failed'].includes(job.state))) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() => setRecording(job)}
                  >
                    本人登记
                  </Button>
                )}
                {job.mode === 'web' && job.state !== 'submitting' && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() =>
                        void run(async () => {
                          await api.copy({ brandId, jobId: job.id, field: 'all' })
                          toast.success('已复制投稿文案')
                        })
                      }
                    >
                      复制文案
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() =>
                        void run(async () => {
                          await api.copy({ brandId, jobId: job.id, field: 'mediaPaths' })
                          toast.success('已复制上传路径')
                        })
                      }
                    >
                      复制素材路径
                    </Button>
                    {job.coverId && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() =>
                          void run(async () => {
                            await api.copy({ brandId, jobId: job.id, field: 'coverPath' })
                            toast.success('已复制封面路径')
                          })
                        }
                      >
                        复制封面路径
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() => void run(() => api.reveal({ brandId, jobId: job.id }))}
                    >
                      打开素材位置
                    </Button>
                  </>
                )}
              </div>
              {handoffs[job.id] && (
                <details className="dys-publish-details">
                  <summary>查看本次上传文件</summary>
                  {handoffs[job.id].mediaPaths.map((path) => (
                    <p key={path}>{path}</p>
                  ))}
                  {handoffs[job.id].coverPath && <p>封面 {handoffs[job.id].coverPath}</p>}
                  <p>文案 {handoffs[job.id].copyPath}</p>
                </details>
              )}
            </section>
          ))}
      </section>
      {coverStudio === draftScope && (
        <CoverStudioDialog
          key={draftScope}
          brandId={brandId}
          recipe={draft.coverRecipe}
          initialTitle={draft.title}
          initialSourceId={draft.mediaIds[0] ?? null}
          draftBody={draft.body}
          media={media}
          selected={selected}
          close={() => setCoverStudio(null)}
          change={(recipe) => {
            const current = working.current
            if (mounted.current && current.id === draft.id && current.kind === draft.kind)
              change({ ...current, coverRecipe: recipe })
          }}
          pickSource={async (kind) => {
            const files = await pickFiles(kind)
            return files[0]
          }}
          apply={async (recipe, coverIds, generated) => {
            const current = working.current
            if (!mounted.current || current.id !== draft.id || current.kind !== draft.kind)
              throw new Error('当前稿件已切换。')
            const next = applyGeneratedCovers(
              { ...current, coverRecipe: recipe },
              selected,
              coverIds
            )
            updateMedia(generated)
            change(next)
            await persist(next)
          }}
        />
      )}
      {editing && (
        <PlatformDraftDialog
          brandId={brandId}
          value={targetFor(draft, editing)}
          draft={draft}
          media={media}
          busy={locked}
          close={() => setEditing(null)}
          locate={locate}
          pick={(kind) => run(() => pickFiles(kind))}
          save={(target) => {
            change(updateTarget(working.current, target))
            setEditing(null)
          }}
        />
      )}
      {confirmTargets && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !locked) setConfirmTargets(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {confirmTargets.length > 1 ? '确认开始本批投稿' : '确认开始这项投稿'}
              </DialogTitle>
              <DialogDescription>
                为选中的平台准备材料，并打开各网页创作台。可能打开多个窗口。抖音官方提交会另行核对确认。
              </DialogDescription>
            </DialogHeader>
            <ul className="dys-stack">
              {shownPlans.map(({ platform, mode, problem }) => (
                <li key={platform}>
                  <strong>{platformGuides[platform].name}</strong> {' · '}
                  {problem ||
                    (mode === 'web' ? '准备材料并打开创作台' : '生成抖音预览，等待单独确认')}
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => setConfirmTargets(null)}
              >
                取消
              </Button>
              <Button
                size="sm"
                disabled={locked || shownPlans.every(({ problem }) => !!problem)}
                onClick={() => void run(() => start(shownPlans))}
              >
                确认准备所选平台
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {preview && (
        <CliConfirmDialog
          preview={preview.value}
          busy={locked}
          canSubmit={account?.accountKey === preview.accountKey}
          close={() => setPreview(null)}
          submit={() =>
            void run(async () => {
              if (accountRef.current?.accountKey !== preview.accountKey)
                throw new Error('抖音授权已变更，请重新核对。')
              const job = await api.submitDouyin({
                brandId,
                jobId: preview.jobId,
                ticket: preview.value.ticket
              })
              saveJob(job)
              setPreview(null)
            })
          }
        />
      )}
      {recording && (
        <RecordDialog
          key={recording.id}
          job={recording}
          busy={locked}
          close={() => setRecording(null)}
          save={(input) => {
            void run(async () => {
              const job = await api.recordManual({ brandId, jobId: recording.id, ...input })
              saveJob(job)
              setRecording(null)
            })
          }}
        />
      )}
    </>
  )
}
