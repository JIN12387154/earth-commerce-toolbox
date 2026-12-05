import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { isCloudPlatform } from '@shared/aitoearn'
import AiToEarnSetup from './AiToEarnSetup'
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
  type DistributionPlatform,
  type WebVideoCreatorStatus
} from '@shared/distribution'
import {
  douyinPublishLimitation,
  type DouyinPublishCapability,
  type DouyinPublishPreview
} from '@shared/douyin-studio'
import { platformGuides, rulesCheckedOn } from '@shared/platform-guides'
import type { PublishContext } from './DouyinStudioPage'
import {
  applyGeneratedCovers,
  describeJob,
  draftInput,
  freshDraft,
  platformMarks,
  postingRoute,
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
  detail: string
  problem: string
}
type JobActivity = Partial<Record<DistributionPlatform, string>>
type LoginCheck = 'opening' | 'waiting' | 'checking' | WebVideoCreatorStatus

function loginFeedback(check: LoginCheck): string {
  if (check === 'opening') return '正在打开创作台…'
  if (check === 'waiting') return '请在创作台核对账号，回到投稿页点「检查平台登录」。'
  if (check === 'checking') return '正在检查投稿入口…'
  return check.message
}

export default function PublishPage(): React.JSX.Element {
  const { brand, account, interactionLocked, onDistributionBusy } =
    useOutletContext<PublishContext>()
  const api = window.api.distribution
  const brandId = brand.id
  const { draft, drafts, saveState, working, initialize, select, change, persist } =
    useDistributionDrafts(brandId)
  const [media, setMedia] = useState<DistributionMedia[]>([])
  const [jobs, setJobs] = useState<DistributionJob[]>([])
  const [handoffs, setHandoffs] = useState<Record<string, DistributionHandoff>>({})
  const [cliCapability, setCliCapability] = useState<DouyinPublishCapability>({
    state: 'unverified'
  })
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
  const [retryReview,setRetryReview]=useState<{job:DistributionJob;account:string;accountId:string}|null>(null)
  const [activity, setActivity] = useState<JobActivity>({})
  const [jobErrors, setJobErrors] = useState<Record<string, string>>({})
  const [loginChecks, setLoginChecks] = useState<Partial<Record<DistributionPlatform, LoginCheck>>>({})
  const clearChecks = useCallback(() => { pendingChecks.current.clear(); setLoginChecks({}) }, [])
  const returnFromLogin = useRef<DistributionPlatform | null>(null)
  const pendingChecks = useRef(new Map<DistributionPlatform, Promise<WebVideoCreatorStatus>>())
  const [selected, setSelected] = useState<DistributionPlatform[]>(distributionPlatforms.slice())
  const lock = useRef(false)
  const accountRef = useRef(account)
  const mounted = useRef(false)
  const locked = busy || interactionLocked
  const automatic = draft.kind === 'video'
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
    const [data, cli] = await Promise.all([
      api.list({ brandId }),
      window.api.douyinStudio
        .forBrand(brandId)
        .publishCapability()
        .catch((): DouyinPublishCapability => ({ state: 'unverified' }))
    ])
    if (!mounted.current) return
    initialize(data.drafts)
    setCliCapability(cli)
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

  useEffect(() => api.onJobUpdate(({ brandId: updatedBrand, job }) => {
    if (updatedBrand === brandId) setJobs((previous) =>
      [job, ...previous.filter(({ id }) => id !== job.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    )
  }), [api, brandId])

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
    const oldJob = statusByPlatform[platform]
    const checked = loginChecks[platform]
    let problem = validateTarget(draft, platform, media, typeof checked === 'object' ? checked.maxVideoBytes : undefined, typeof checked === 'object' && checked.coverRequired)
    if (automatic && !problem && (typeof checked !== 'object' || !checked.ready || !checked.verifiedAccountId))
      problem = typeof checked === 'object' ? checked.message : '请先检查平台登录并核对账号'
    if (oldJob?.state === 'submitted') problem = '这份稿已在该平台登记或获受理，可新建稿件后再投稿'
    if (oldJob?.state === 'unknown')
      problem = '须先在平台核对原任务，避免重复投稿'
    if (oldJob?.state === 'submitting') problem = '正在处理当前稿件'
    return {
      platform,
      detail: automatic ? (typeof checked === 'object' ? checked.message : '使用当前档案的 AiToEarn 发布账号。') : postingRoute(draft, platform, cliCapability, !!account).detail,
      problem
    }
  }

  async function openJob(job: DistributionJob): Promise<void> {
    const prepared = await api.openWeb({ brandId, jobId: job.id })
    if (mounted.current) setHandoffs((previous) => ({ ...previous, [job.id]: prepared }))
    saveJob(prepared.job)
    setJobError(job, '')
  }

  async function publishVideoJob(job: DistributionJob, confirmedId?:string): Promise<void> {
    const checked=loginChecks[job.platform]
    const expectedAccountId=confirmedId || (typeof checked==='object' && checked.ready && checked.verifiedAccountId)
    if (!expectedAccountId) throw new Error('请先核对接收本次投稿的账号。')
    setJobError(job, '')
    saveJob(await api.publishWebVideo({ brandId, jobId: job.id, expectedAccountId }))
  }

  const checkCreatorLogins = useCallback(async (platforms: readonly DistributionPlatform[] = distributionPlatforms): Promise<void> => {
    setLoginChecks(previous => ({ ...previous, ...Object.fromEntries(platforms.map(id => [id, 'checking'])) }))
    await Promise.all(platforms.map(async (platform) => {
      let check = pendingChecks.current.get(platform)
      if (!check) {
        check = api.checkWebVideoCreator({ brandId, platform }).catch((failure): WebVideoCreatorStatus => ({
          ready: false,
          message: errorText(failure)
        }))
        pendingChecks.current.set(platform, check)
      }
      const status = await check
      if (pendingChecks.current.get(platform) !== check) return
      pendingChecks.current.delete(platform)
      if (mounted.current) setLoginChecks((previous) => ({ ...previous, [platform]: status }))
    }))
  }, [api, brandId])

  useEffect(() => {
    const onFocus = (): void => {
      const platform = returnFromLogin.current
      if (!platform) return
      returnFromLogin.current = null
      void checkCreatorLogins([platform])
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [checkCreatorLogins])

  function openCreatorLogin(platform: DistributionPlatform): void {
    void run(async () => {
      pendingChecks.current.delete(platform)
      returnFromLogin.current = platform
      setLoginChecks(previous => ({ ...previous, [platform]: 'opening' }))
      try {
        await window.api.creatorAccounts.aiLogin({ brandId, platform })
        if (mounted.current) setLoginChecks(previous => previous[platform] === 'opening'
          ? { ...previous, [platform]: 'waiting' } : previous)
      } catch (failure) {
        if (returnFromLogin.current === platform) returnFromLogin.current = null
        if (mounted.current) setLoginChecks(previous => ({
          ...previous, [platform]: { ready: false, message: errorText(failure) }
        }))
      }
    })
  }

  async function inspectJob(job: DistributionJob): Promise<void> {
    const limitation = douyinPublishLimitation(cliCapability)
    if (limitation) throw new Error(limitation)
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
    const executionDraft = {
      ...current,
      targets: distributionPlatforms.map(
        (platform) => current.targets.find((item) => item.platform === platform) ?? { platform }
      )
    }
    await persist(current)
    const queuedJobs = (await Promise.all(
      usable.map(async ({ platform }): Promise<DistributionJob | undefined> => {
        try {
          const [job] = await api.enqueue({
            brandId,
            draft: executionDraft,
            platforms: [platform],
            ...(platform === 'douyin' ? { douyinMode: 'web' } : {})
          })
          if (!job) throw new Error('未生成该平台任务，请重试。')
          saveJob(job)
          return ['submitted', 'unknown', 'submitting'].includes(job.state) ? undefined : job
        } catch (failure) {
          setTargetStatus(platform, errorText(failure))
          return undefined
        }
      })
    )).filter((job) => job !== undefined)

    async function process(job: DistributionJob): Promise<void> {
      try {
        if (current.kind === 'video') await publishVideoJob(job)
        else await openJob(job)
      } catch (failure) {
        setJobError(job, errorText(failure))
      }
    }
    if (current.kind === 'video') {
      // Limit simultaneous large uploads while a slow platform leaves the other slot available.
      const pending = queuedJobs.values()
      const processPending = async (): Promise<void> => {
        for (const job of pending) await process(job)
      }
      await Promise.all([processPending(), processPending()])
    } else await Promise.all(queuedJobs.map(process))
    await refresh().catch((failure) => {
      if (mounted.current) setError(errorText(failure))
    })
  }

  function retry(job: DistributionJob): void {
    void run(async () => {
      try {
        if (job.mode === 'web' && job.browserPublish) {
          const checked=await api.checkWebVideoCreator({brandId,platform:job.platform})
          if (!checked.ready || !checked.verifiedAccountId) throw new Error(checked.message)
          setRetryReview({job,account:checked.message,accountId:checked.verifiedAccountId})
        }
        else if (job.mode === 'web') await openJob(job)
        else await inspectJob(job)
      } catch (failure) {
        setJobError(job, errorText(failure))
        await refresh().catch(() => undefined)
      }
    })
  }

  const shownPlans = (confirmTargets ?? []).map(plan)
  const allPlans = distributionPlatforms.map(plan)
  const selectedPlans = allPlans.filter(({ platform }) => selected.includes(platform))
  const readyCount = selectedPlans.filter(({ problem }) => !problem).length

  function requestPosting(platforms: DistributionPlatform[]): void {
    const plans = allPlans.filter(({ platform }) => platforms.includes(platform))
    if (automatic) setConfirmTargets(platforms)
    else void run(() => start(plans))
  }

  function renderTarget({ platform, detail, problem }: PlannedTarget): React.JSX.Element {
    const name = platformGuides[platform].name
    const job = statusByPlatform[platform]
    const status = automatic && job?.state === 'handed_off'
      ? { text: '待自动发布', tone: 'blue' }
      : describeJob(job)
    const complete = job?.state === 'submitted'
    const issue = activity[platform] || (!complete && job?.state !== 'submitting' ? problem : '')
    const check = automatic ? loginChecks[platform] : undefined
    const login = typeof check === 'object' ? check : undefined
    return (
      <article key={platform} className={`dys-target ${automatic ? 'dys-target-official' : ''}`}>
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
            <strong className="dys-truncate">{name}</strong>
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
            {login && <span className={`dys-publish-chip ${login.ready ? 'green' : 'amber'}`}>
              {login.ready ? '发布账号就绪' : '需配置账号'}
            </span>}
          </div>
          <p
            className={issue ? 'dys-error' : 'dys-muted'}
            aria-live={activity[platform] ? 'polite' : undefined}
          >
            {issue || (job && (complete || job.state === 'failed' || job.state === 'submitting') ? job.message : login?.message || detail)}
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
          {automatic && (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => openCreatorLogin(platform)}>
              {isCloudPlatform(platform) ? '授权平台账号' : '在 Chrome 登录'}
            </Button>
          )}
          {!automatic && job?.mode === 'web' && job.state === 'handed_off' && (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => setRecording(job)}>
              本人登记
            </Button>
          )}
          {!complete && (!job || !['unknown', 'submitting'].includes(job.state)) && (
            <Button
              size="sm"
              variant={automatic ? 'default' : 'outline'}
              disabled={locked || !!problem}
              onClick={() => requestPosting([platform])}
            >
              {automatic ? '自动发布' : job?.state === 'handed_off' ? '再打开' : '打开创作台'}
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
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => void run(automatic ? checkCreatorLogins : refresh)}
            >
              {automatic ? (Object.values(loginChecks).includes('checking') ? '正在检查登录…' : '检查平台登录') : '检查素材与队列'}
            </Button>
          </div>
          {automatic && <AiToEarnSetup key={brandId} brandId={brandId} brandName={brand.name} disabled={locked} onChange={clearChecks} />}
          {automatic && Object.keys(loginChecks).length > 0 && (
            <div className="dys-login-results" role="status" aria-label="平台登录检查" aria-live="polite">
              {distributionPlatforms.map(platform => {
                const check = loginChecks[platform]
                return check && <p key={platform}>
                  <strong>{platformGuides[platform].name}</strong>
                  <span>{loginFeedback(check)}</span>
                </p>
              })}
            </div>
          )}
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
              disabled={locked || !readyCount}
              onClick={() => requestPosting(selected)}
            >
              {automatic ? '一键发布' : '打开所选创作台'}（{readyCount}）
            </Button>
          </div>
          <section className="dys-stack">
            <div className={`dys-between dys-target-group ${automatic ? '' : 'is-web'}`}>
              <h3>{automatic ? '视频自动发布' : '图文创作台投稿'}</h3>
              <span className="dys-muted">{automatic ? '首次打开「AiToEarn 发布设置」连接账号' : '在创作台上传并发布'}</span>
            </div>
            {allPlans.map(renderTarget)}
          </section>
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
                    {job.browserPublish ? '重试自动发布' : job.mode === 'web' ? '继续打开创作台' : '重新核对抖音'}
                  </Button>
                )}
                {job.state === 'unknown' && job.aiFlow && <Button size="sm" variant="outline" disabled={locked} onClick={()=>void run(async()=>{
                  const updated=await api.refreshAiReceipt({brandId,jobId:job.id});saveJob(updated)
                  if(updated.state==='unknown')toast.info('AiToEarn 暂无最终回执。')
                })}>查询 AiToEarn 回执</Button>}
                {job.state === 'unknown' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() =>
                      void run(async () => {
                        const accounts = window.api.creatorAccounts
                        if (job.browserPublish && isCloudPlatform(job.platform)) {
                          await accounts.aiOpen({ brandId, destination: 'center' })
                        } else if (job.browserPublish) {
                          await accounts.aiLogin({ brandId, platform: job.platform })
                        } else {
                          await accounts.open({ brandId, platform: job.platform, mode: 'account' })
                        }
                      })
                    }
                  >
                    {job.aiFlow ? '打开 AiToEarn 核对' : '打开创作台核对'}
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
      {retryReview && <Dialog open onOpenChange={open=>{if(!open)setRetryReview(null)}}><DialogContent>
        <DialogHeader><DialogTitle>重新发布到{platformGuides[retryReview.job.platform].name}</DialogTitle><DialogDescription>{retryReview.account}。请核对原任务《{retryReview.job.title}》及平台默认可见范围。{isCloudPlatform(retryReview.job.platform)?'本次会将视频和封面上传至 AiToEarn 素材空间。':'本次将通过 AiToEarn 的 Chrome 扩展投稿。'}</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={()=>setRetryReview(null)}>取消</Button><Button onClick={()=>{const {job,accountId}=retryReview;setRetryReview(null);void run(()=>publishVideoJob(job,accountId))}}>确认重试</Button></DialogFooter>
      </DialogContent></Dialog>}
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
              <DialogTitle>确认发布到 {shownPlans.filter(({ problem }) => !problem).length} 个平台</DialogTitle>
              <DialogDescription>
                请核对「{brand.name}」的发布账号和稿件。抖音、小红书、视频号通过 Chrome 的 AiToEarn 扩展发布。快手、B 站会将所选视频及封面上传至 AiToEarn 素材空间并提交。可见范围沿用平台默认设置。
              </DialogDescription>
            </DialogHeader>
            <ul className="dys-stack">
              {shownPlans.map(({ platform, problem, detail }) => (
                <li key={platform}>
                  <strong>{platformGuides[platform].name}</strong> {' · '}
                  {problem || (targetFor(draft, platform).title || draft.title) + ' · ' + detail}
                  {!problem && platform==='bilibili' && <span> · {targetFor(draft,platform).bilibiliCopyright===2?'转载':'原创'}</span>}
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
                确认发布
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
