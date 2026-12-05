import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useMatch } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { DouyinAccount, DouyinLogin } from '@shared/douyin-studio'
import { OWNER_CREATOR_ID, type CreatorBrand, type CreatorState } from '@shared/creator-accounts'
import { CreatorAccountsDialog } from './CreatorAccountsDialog'
import { DouyinStudioGuide } from './DouyinStudioGuide'
import { dateText, errorText, type StudioContext, type TopicDraft } from './studio-state'
import './studio.css'

const tabs = [
  ['topics', '选题推荐'],
  ['review', '作品复盘'],
  ['comments', '评论'],
  ['publish', '投稿']
]

const dateHasPassed = (date?: string | null): boolean =>
  Boolean(date && Date.parse(date) <= Date.now())

export default function DouyinStudioPage(): React.JSX.Element {
  const creatorApi = window.api.creatorAccounts
  const [creators, setCreators] = useState<CreatorState | null>(null)
  const [loadError, setLoadError] = useState('')
  const [switching, setSwitching] = useState(false)
  const [managementOpen, setManagementOpen] = useState(false)
  const [distributionBusy, setDistributionBusy] = useState(false)
  const switchLock = useRef(false)
  const brand = creators?.brands.find(({ id }) => id === creators.activeId)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      setCreators(await creatorApi.list())
    } catch (error) {
      setLoadError(errorText(error))
    }
  }, [creatorApi])

  useEffect(() => {
    void load()
  }, [load])

  async function switchBrand(id: string): Promise<void> {
    if (id === brand?.id || switchLock.current || distributionBusy) return
    switchLock.current = true
    setSwitching(true)
    try {
      setCreators(await creatorApi.switchTo(id))
      setManagementOpen(false)
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      switchLock.current = false
      setSwitching(false)
    }
  }

  return (
    <>
      {brand && creators ? (
        <BrandStudio
          key={`studio-${brand.id}`}
          brand={brand}
          creators={creators}
          busy={switching || distributionBusy}
          onDistributionBusy={setDistributionBusy}
          switchBrand={switchBrand}
          manage={() => setManagementOpen(true)}
        />
      ) : (
        <div className="douyin-studio">
          <div className="dys-body">
            <section className="dys-card dys-empty" role={loadError ? 'alert' : 'status'}>
              <strong>{loadError || '正在读取行业档案…'}</strong>
              {loadError && (
                <Button variant="outline" onClick={() => void load()}>
                  重新读取
                </Button>
              )}
            </section>
          </div>
        </div>
      )}
      {brand && (
        <CreatorAccountsDialog
          key={`accounts-${brand.id}`}
          brand={brand}
          open={managementOpen}
          onOpenChange={setManagementOpen}
          onUpdate={(state) =>
            setCreators((previous) => ({
              ...state,
              activeId: previous?.activeId ?? state.activeId
            }))
          }
        />
      )}
    </>
  )
}

export interface PublishContext {
  brand: CreatorBrand
  account: (DouyinAccount & { accountKey: string }) | null
  accountStatus: string
  interactionLocked: boolean
  onDistributionBusy(busy: boolean): void
}

function BrandStudio({
  brand,
  creators,
  busy,
  onDistributionBusy,
  switchBrand,
  manage
}: {
  brand: CreatorBrand
  creators: CreatorState
  busy: boolean
  onDistributionBusy(busy: boolean): void
  switchBrand(id: string): Promise<void>
  manage(): void
}): React.JSX.Element {
  const api = useMemo(() => window.api.douyinStudio.forBrand(brand.id), [brand.id])
  const publishing = !!useMatch('/douyin-ops/publish')
  const [account, setAccount] = useState<DouyinAccount | null>(null)
  const [accountError, setAccountError] = useState('')
  const [readingAccount, setReadingAccount] = useState(true)
  const [installingCli, setInstallingCli] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [loginOpen, setLoginOpen] = useState(false)
  const [login, setLogin] = useState<DouyinLogin | null>(null)
  const [loginError, setLoginError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const accountRequest = useRef(0)
  const loginRequest = useRef(0)
  const loginBusy = useRef(false)

  const refreshAccount = useCallback(async () => {
    const request = ++accountRequest.current
    setReadingAccount(true)
    try {
      if (!api) throw new Error('抖音运营连接不可用。请重启机主版后重试。')
      const result = await api.account()
      if (request !== accountRequest.current) return
      setAccount(result)
      setAccountError('')
    } catch (error) {
      if (request !== accountRequest.current) return
      setAccount(null)
      setAccountError(errorText(error))
    } finally {
      if (request === accountRequest.current) setReadingAccount(false)
    }
  }, [api])

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshAccount(), 0)
    return () => {
      window.clearTimeout(timer)
      // Invalidate every request still in flight when the layout leaves.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      accountRequest.current++
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loginRequest.current++
    }
  }, [refreshAccount])

  useEffect(() => {
    const update = (): void => {
      if (!loginOpen && !busy && !installingCli) void refreshAccount()
    }
    const timer = window.setInterval(update, 60_000)
    window.addEventListener('focus', update)
    return () => {
      window.removeEventListener('focus', update)
      window.clearInterval(timer)
    }
  }, [busy, installingCli, loginOpen, refreshAccount])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), loginOpen ? 1_000 : 15_000)
    return () => window.clearInterval(timer)
  }, [loginOpen])

  async function beginLogin(): Promise<void> {
    if (loginBusy.current || busy) return
    loginBusy.current = true
    const request = ++loginRequest.current
    accountRequest.current++
    setReadingAccount(false)
    setLoginOpen(true)
    setLogin(null)
    setLoginError('')
    setLoggingIn(true)
    setRetryAt(0)
    setNow(Date.now())
    try {
      const next = await api.beginLogin()
      if (request !== loginRequest.current) return
      if (next.status === 'success') {
        await refreshAccount()
        if (request === loginRequest.current) setLoginOpen(false)
      } else {
        setLogin(next)
        setRetryAt(Date.now() + (next.retryAfterSeconds ?? 0) * 1000)
      }
    } catch (error) {
      if (request === loginRequest.current) setLoginError(errorText(error))
    } finally {
      loginBusy.current = false
      if (request === loginRequest.current) setLoggingIn(false)
    }
  }

  async function completeLogin(): Promise<void> {
    if (loginBusy.current || dateHasPassed(login?.expiresAt) || Date.now() < retryAt) return
    loginBusy.current = true
    const request = ++loginRequest.current
    setLoggingIn(true)
    setLoginError('')
    try {
      const next = await api.completeLogin()
      if (request !== loginRequest.current) return
      if (next.status === 'pending') {
        setLogin((previous) => ({ ...previous, ...next }))
        setRetryAt(Date.now() + (next.retryAfterSeconds ?? 0) * 1000)
        return
      }
      await refreshAccount()
      if (request === loginRequest.current) setLoginOpen(false)
    } catch (error) {
      if (request === loginRequest.current) setLoginError(errorText(error))
    } finally {
      loginBusy.current = false
      if (request === loginRequest.current) setLoggingIn(false)
    }
  }

  function closeLogin(): void {
    if (loginBusy.current) return
    loginRequest.current++
    setLoginOpen(false)
    setLoggingIn(false)
    void refreshAccount()
  }

  async function installCli(): Promise<void> {
    if (installingCli) return
    setInstallingCli(true)
    try {
      await api.installCli()
      accountRequest.current++
      setAccount({ installed: true, loggedIn: false, accountKey: null, label: null, expiresAt: null })
      setAccountError('')
      setReadingAccount(false)
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setInstallingCli(false)
    }
  }

  const expiresAt = account?.expiresAt ? Date.parse(account.expiresAt) : NaN
  const needsCli = account?.installed === false
  const expired = expiresAt <= now
  const active =
    account?.loggedIn && !expired && account.accountKey
      ? { ...account, accountKey: account.accountKey }
      : null
  const loginExpiresAt = login?.expiresAt ? Date.parse(login.expiresAt) : NaN
  const qrExpired = loginExpiresAt <= now

  const status = active
    ? '已授权'
    : expired
      ? '授权已过期'
      : account?.installed
        ? '待授权'
        : '连接待就绪'
  const publishContext: PublishContext = {
    brand,
    account: loginOpen ? null : active,
    accountStatus: readingAccount ? '正在检查授权' : accountError ? '授权状态无法读取' : status,
    interactionLocked: busy || loginOpen,
    onDistributionBusy
  }
  return (
    <div className="douyin-studio">
      <header className="dys-header">
        <div className="dys-header-top">
          <h1>抖音运营</h1>
          <div className="dys-inline">
            <DouyinStudioGuide />
            <label className="dys-industry">
              <span>行业档案</span>
              <select
                aria-label="当前行业档案"
                disabled={busy || loginOpen}
                value={brand.id}
                onChange={(event) => void switchBrand(event.target.value)}
              >
                {creators.brands.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" variant="outline" disabled={busy || loginOpen} onClick={manage}>
              管理档案
            </Button>
          </div>
        </div>
        <div className="dys-header-line">
          <nav aria-label="抖音运营" className="dys-tabs">
            {tabs.map(([path, label]) => (
              <NavLink key={path} to={path} end>
                {label}
              </NavLink>
            ))}
          </nav>
          {!publishing && <div className="dys-account">
            <span className={active ? 'dys-status dys-authorized' : 'dys-status'}>
              {active?.label ? `${active.label} · ` : '抖音 CLI · '}
              {publishContext.accountStatus}
            </span>
            {needsCli && (
              <Button size="sm" disabled={installingCli || busy} onClick={() => void installCli()}>
                {installingCli ? '正在安装抖音官方 CLI…' : '安装抖音官方 CLI'}
              </Button>
            )}
            {needsCli && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void api.openInstallGuide().catch((error) => toast.error(errorText(error)))
                }
              >
                查看官方安装指南
              </Button>
            )}
            {account?.installed ? (
              <Button
                size="sm"
                variant="outline"
                disabled={loggingIn || busy}
                onClick={() => void beginLogin()}
              >
                {active ? '扫码重登 / 切号' : '扫码登录'}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={readingAccount || busy || loginOpen || installingCli}
                onClick={() => void refreshAccount()}
              >
                {readingAccount ? '连接中…' : '重新连接'}
              </Button>
            )}
          </div>}
        </div>
      </header>
      <div className="dys-body">
        {publishing ? (
          <Outlet context={publishContext} />
        ) : active && !loginOpen ? (
          <AccountOutlet key={active.accountKey} api={api} account={active} brand={brand} />
        ) : (
          <section className="dys-card dys-empty" role={accountError ? 'alert' : 'status'}>
            <strong>
              {accountError
                ? '抖音运营连接失败'
                : readingAccount
                  ? '正在检查抖音授权…'
                  : expired
                    ? '抖音授权已过期'
                    : account?.installed
                      ? '请先扫码授权抖音账号'
                      : '未检测到抖音官方 CLI'}
            </strong>
            {accountError && <p>{accountError}</p>}
            {needsCli && <p>安装后在此扫码授权。按官方指南手动安装时，回到这里点击「重新连接」。</p>}
          </section>
        )}
      </div>
      <Dialog
        open={loginOpen}
        onOpenChange={(open) => {
          if (!open) closeLogin()
        }}
      >
        <DialogContent className="sm:max-w-sm" showCloseButton={!loggingIn}>
          <DialogHeader>
            <DialogTitle>抖音扫码授权</DialogTitle>
            <DialogDescription>打开抖音 App 扫描二维码，在手机上确认授权。</DialogDescription>
          </DialogHeader>
          {login?.qrImage && !qrExpired && (
            <img
              className="mx-auto size-52 rounded-md border bg-white object-contain"
              src={login.qrImage}
              alt="抖音授权二维码"
            />
          )}
          {login?.expiresAt && !qrExpired && (
            <p className="dys-muted text-center">有效至 {dateText(login.expiresAt)}</p>
          )}
          {qrExpired && <p role="status">二维码已过期，请重新获取。</p>}
          {loginError && (
            <p role="alert" className="dys-error">
              {loginError}
            </p>
          )}
          {login && !login.qrImage && !qrExpired && (
            <p role="status">暂未取得二维码，请重新获取。</p>
          )}
          {login?.qrImage && !qrExpired ? (
            <Button disabled={loggingIn || now < retryAt} onClick={() => void completeLogin()}>
              {loggingIn
                ? '正在确认…'
                : now < retryAt
                  ? `等待授权（${Math.ceil((retryAt - now) / 1000)} 秒）`
                  : '我已扫码，完成登录'}
            </Button>
          ) : (
            <Button disabled={loggingIn} onClick={() => void beginLogin()}>
              {loggingIn ? '正在连接…' : '重新获取二维码'}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AccountOutlet(
  props: Omit<
    StudioContext,
    'drafts' | 'saveDraft' | 'removeDraft' | 'accountScope' | 'topicKeyword'
  > & { brand: CreatorBrand }
): React.JSX.Element {
  const accountScope =
    props.brand.id === OWNER_CREATOR_ID
      ? props.account.accountKey
      : `${props.brand.id}:${props.account.accountKey}`
  const storageKey = `earth:douyin-topic-drafts:${accountScope}`
  const [drafts, setDrafts] = useState<TopicDraft[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      return Array.isArray(saved)
        ? saved.filter(
            (item: TopicDraft) => item?.id && item.title && typeof item.basis === 'string'
          )
        : []
    } catch {
      return []
    }
  })
  const latest = useRef(drafts)
  function store(next: TopicDraft[], message: string): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      latest.current = next
      setDrafts(next)
      toast.success(message)
    } catch {
      toast.error('无法写入本机选题草稿。')
    }
  }
  const context: StudioContext = {
    ...props,
    accountScope,
    topicKeyword:
      props.brand.id === OWNER_CREATOR_ID
        ? '带货测评'
        : [...props.brand.name].slice(0, 100).join(''),
    drafts,
    saveDraft: (draft) => {
      if (latest.current.some((item) => item.id === draft.id)) return
      store([draft, ...latest.current], '已加入本机选题草稿')
    },
    removeDraft: (id) =>
      store(
        latest.current.filter((item) => item.id !== id),
        '已移除选题草稿'
      )
  }
  return <Outlet context={context} />
}
