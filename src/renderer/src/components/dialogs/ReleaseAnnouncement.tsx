import { useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, X } from 'lucide-react'
import { toast } from 'sonner'
import type { AppReleaseStatus } from '@shared/releases'
import { EarthLogo } from '@/components/common/EarthLogo'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'

const PLAN_URL = 'https://ocnm980kj17q.feishu.cn/wiki/Yu6dw3s8riIFQqkswVucBQssnK7'
const WECHAT = 'JKING654321'
const UPDATE_TOAST_ID = 'toolbox-release-update'
const notifiedReleases = new Set<string>()

function claimUpdateNotice(key: string): boolean {
  if (notifiedReleases.has(key)) return false
  notifiedReleases.add(key)
  try {
    if (localStorage.getItem(key) === '1') return false
    localStorage.setItem(key, '1')
  } catch {
    // Keep the notification deduplicated in this session if storage is unavailable.
  }
  return true
}

function statusText(status: AppReleaseStatus | null, failed: boolean): string {
  if (failed) return '暂无法读取更新状态，请重试。'
  if (!status) return '正在读取版本信息…'
  switch (status.state) {
    case 'checking':
      return '正在检查更新…'
    case 'update-available':
      return status.release ? `发现新版本 v${status.release.version}` : '发现新版本'
    case 'current':
      return status.message || '已是最新版本'
    case 'unconfigured':
      return '更新服务未配置。'
    case 'error':
      return '暂无法检查更新，请稍后重试。'
    default:
      return '尚未检查更新'
  }
}

type ReleaseAction = 'check' | 'open-link'

export function ReleaseAnnouncement({ collapsed }: { collapsed: boolean }): React.JSX.Element {
  const [status, setStatus] = useState<AppReleaseStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'announcement' | 'release'>('announcement')
  const [pending, setPending] = useState<ReleaseAction | null>(null)
  const actionInProgress = useRef(false)
  const [statusFailed, setStatusFailed] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const release = status?.state === 'update-available' ? status.release : null
  const detail = mode === 'release' && release
  const showingDetail = Boolean(detail)
  const updateKey =
    release && status?.repository
      ? `earth.toolbox.update-notice:${status.repository.toLowerCase()}@${release.version}`
      : null
  const checkedVersion = release?.version

  useEffect(() => {
    let active = true
    let receivedEvent = false
    const unsubscribe = window.api.releases.onStatus((next) => {
      receivedEvent = true
      setStatus(next)
      setStatusFailed(false)
    })
    void window.api.releases.getStatus().then(
      (next) => {
        if (active && !receivedEvent) setStatus(next)
      },
      () => {
        if (active && !receivedEvent) setStatusFailed(true)
      }
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!updateKey || open) toast.dismiss(UPDATE_TOAST_ID)
    if (!updateKey || !claimUpdateNotice(updateKey) || open) return
    toast(`发现新版本 v${checkedVersion}`, {
      id: UPDATE_TOAST_ID,
      description: '也可以点击左上角头像查看详情。',
      duration: 10000,
      action: {
        label: '查看新版',
        onClick: () => {
          setMode('release')
          setOpen(true)
        }
      },
      cancel: { label: '稍后', onClick: () => undefined }
    })
  }, [checkedVersion, open, updateKey])

  useEffect(() => {
    if (open) heading.current?.focus()
  }, [open, showingDetail])

  function changeOpen(nextOpen: boolean): void {
    setOpen(nextOpen)
    if (nextOpen) setMode('announcement')
  }

  async function runAction(action: ReleaseAction): Promise<void> {
    if (actionInProgress.current) return
    actionInProgress.current = true
    setPending(action)
    try {
      if (action === 'check') {
        setStatusFailed(false)
        const next = await window.api.releases.check()
        setStatus(next)
        if (next.state === 'update-available' && next.release) setMode('release')
      } else {
        await window.api.releases.openLink('release')
      }
    } catch {
      if (action === 'check') setStatusFailed(true)
      else toast.error('暂无法打开下载页，请重试。')
    } finally {
      actionInProgress.current = false
      setPending(null)
    }
  }

  const checking = status?.state === 'checking' || pending === 'check'

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="公告与更新"
          aria-describedby={release ? 'toolbox-update-available' : undefined}
          title={release ? `公告与更新 · 发现 v${release.version}` : '公告与更新'}
          className={`flex min-w-0 items-center rounded-lg text-left hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] data-[state=open]:bg-[var(--accent-soft)] ${
            collapsed ? 'p-1' : 'gap-2.5 px-2 py-1'
          }`}
        >
          <span className="relative flex size-8 shrink-0 items-center justify-center">
            <EarthLogo className="size-8" />
            {release && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-white bg-red-500"
              />
            )}
          </span>
          {release && (
            <span id="toolbox-update-available" className="sr-only">
              有新版本
            </span>
          )}
          {!collapsed && (
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-semibold tracking-tight">地球带货工具箱</span>
              <span className="truncate font-mono text-[10px] text-[var(--text-tertiary)]">
                地球带货日记{status ? ` · ${status.currentVersion}` : ''}
              </span>
            </span>
          )}
        </button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto p-4 sm:max-w-[520px] [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-ring"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          heading.current?.focus()
        }}
      >
        <DialogHeader className="gap-1 pr-8 text-left">
          <DialogTitle ref={heading} tabIndex={-1} className="text-base outline-none">
            {detail ? '新版本详情' : '工具箱公告'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {status ? `当前版本 v${status.currentVersion}` : '地球带货工具箱'}
          </DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="关闭公告与更新"
            className="absolute top-2 right-2 size-8"
          >
            <X />
          </Button>
        </DialogClose>
        {detail ? (
          <>
            <section className="min-w-0 space-y-2 text-sm">
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 font-semibold wrap-anywhere">{detail.title}</h3>
                <span className="shrink-0 rounded-full border bg-muted px-2 py-0.5 text-xs">
                  v{detail.version}
                </span>
              </div>
              <p className="max-h-64 overflow-y-auto rounded-md border bg-[var(--surface-muted)] p-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
                {detail.body || '本次发布未附更新说明。'}
              </p>
              {detail.installer && (
                <p className="rounded-r-md border-l-2 border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 text-xs">
                  下载并运行安装包即可升级。
                </p>
              )}
            </section>
            <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="sm">
                  稍后
                </Button>
              </DialogClose>
              <Button
                type="button"
                size="sm"
                disabled={pending !== null}
                onClick={() => void runAction('open-link')}
              >
                打开下载页
                <ExternalLink aria-hidden="true" />
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-2 rounded-lg border bg-[var(--surface-muted)] p-3 text-sm leading-relaxed">
              <div>
                <p className="font-medium">AI自媒体变现计划：</p>
                <a
                  href={PLAN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-sm wrap-anywhere text-primary underline underline-offset-4 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  {PLAN_URL}
                </a>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t pt-2">
                <div>
                  <p>详情联系V：{WECHAT}</p>
                  <p>抖音号：地球带货日记🌏</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(WECHAT)
                      .then(() => toast.success('微信号已复制'))
                      .catch(() => toast.error('复制失败，请手动复制'))
                  }
                >
                  <Copy aria-hidden="true" />
                  复制微信号
                </Button>
              </div>
            </div>
            {status && (
              <section className="space-y-1 text-sm">
                <h3 className="font-semibold">本版公告</h3>
                <p className="leading-relaxed wrap-anywhere whitespace-pre-wrap">
                  {status.announcement.body}
                </p>
              </section>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p
                role="status"
                className={`text-xs ${
                  statusFailed || status?.state === 'error'
                    ? 'text-red-700'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {statusText(status, statusFailed)}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checking || pending !== null || (!status && !statusFailed)}
                onClick={() => void runAction('check')}
              >
                {checking ? '检查中…' : '检查更新'}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
