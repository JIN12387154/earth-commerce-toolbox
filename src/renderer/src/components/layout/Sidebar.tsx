import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  CodeXml,
  House,
  LibraryBig,
  Link2,
  ListTodo,
  Music2,
  Settings,
  Users
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ReleaseAnnouncement } from '@/components/dialogs/ReleaseAnnouncement'
import { VideoDownloadDialog } from '@/components/media/VideoDownloadDialog'

interface SidebarProps {
  developerMode: boolean
}

interface NavigationItem {
  label: string
  to: string
  icon: LucideIcon
  active?: (pathname: string) => boolean
}

export function Sidebar({ developerMode }: SidebarProps): React.JSX.Element {
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem('sidebar_collapsed') === '1'
  )
  const [syncingIds, setSyncingIds] = useState<Set<number> | null>(null)
  const syncingCount = syncingIds?.size ?? 0
  const [unanalyzedCount, setUnanalyzedCount] = useState<number | null>(null)
  const [cookieConfigured, setCookieConfigured] = useState<boolean | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)

  useEffect(() => {
    void Promise.all([
      window.api.sync.getAllSyncing().then((ids) => setSyncingIds(new Set(ids))),
      window.api.analysis.getUnanalyzedCount().then(setUnanalyzedCount),
      window.api.settings
        .get('douyin_cookie')
        .then((cookie) => setCookieConfigured(Boolean(cookie)))
    ]).catch(() => undefined)

    const unsubscribeSync = window.api.sync.onProgress((progress) => {
      setSyncingIds((current) => {
        const next = new Set(current ?? [])
        if (progress.status === 'syncing') next.add(progress.userId)
        else next.delete(progress.userId)
        return next
      })
    })
    const unsubscribeAnalysis = window.api.analysis.onQueue(() => {
      window.api.analysis
        .getUnanalyzedCount()
        .then(setUnanalyzedCount)
        .catch(() => undefined)
    })
    return () => {
      unsubscribeSync()
      unsubscribeAnalysis()
    }
  }, [])

  const toggleCollapsed = (): void => {
    setCollapsed((current) => {
      localStorage.setItem('sidebar_collapsed', current ? '0' : '1')
      return !current
    })
  }

  const items: NavigationItem[] = [
    { label: '概览', to: '/', icon: House, active: (path) => path === '/' },
    { label: '视频浏览', to: '/browse', icon: Clapperboard },
    {
      label: '内容库',
      to: '/library/videos',
      icon: LibraryBig,
      active: (path) => path.startsWith('/library')
    },
    {
      label: '创作者',
      to: '/creators',
      icon: Users,
      active: (path) => path.startsWith('/creators')
    },
    {
      label: '下载任务',
      to: '/tasks',
      icon: ListTodo,
      active: (path) => path.startsWith('/tasks')
    },
    {
      label: '抖音运营',
      to: '/douyin-ops/topics',
      icon: Music2,
      active: (path) => path.startsWith('/douyin-ops')
    }
  ]
  if (developerMode) items.push({ label: '自定义脚本', to: '/scripts', icon: CodeXml })

  return (
    <aside
      className={`flex h-full shrink-0 flex-col gap-5 border-r border-[var(--border)] bg-[var(--surface)] px-3 py-5 transition-[width] ${
        collapsed ? 'w-[64px]' : 'w-[232px]'
      }`}
    >
      <div className={`flex items-center ${collapsed ? 'flex-col' : 'h-9 justify-between pr-2'}`}>
        <ReleaseAnnouncement collapsed={collapsed} />
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          className="shrink-0 rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <button
        type="button"
        onClick={() => setQuickAddOpen(true)}
        className={`flex h-[38px] items-center justify-center gap-2 rounded-md bg-[#1D1D1F] px-3 text-sm font-medium text-white transition-colors hover:bg-black ${
          collapsed ? 'w-full' : ''
        }`}
      >
        <Link2 size={16} />
        {!collapsed && <span>解析单个作品</span>}
      </button>

      <nav className="flex flex-col gap-1">
        {items.map(({ label, to, icon: Icon, active }) => {
          const selected = active?.(location.pathname) ?? location.pathname === to
          return (
            <Link
              key={to}
              to={to}
              title={collapsed ? label : undefined}
              className={`flex h-10 items-center gap-3 rounded-md px-3 text-sm transition-colors ${
                selected
                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
              } ${collapsed ? 'justify-center px-0' : ''}`}
            >
              <Icon size={18} strokeWidth={1.8} />
              {!collapsed && <span className="min-w-0 flex-1">{label}</span>}
            </Link>
          )
        })}
      </nav>

      <div className="flex-1" />

      {!collapsed && (
        <section className="rounded-lg bg-[var(--surface-muted)] p-3">
          <div className="space-y-2 text-xs text-[var(--text-secondary)]">
            {syncingIds !== null && (
              <StatusLine color="var(--accent)" label={`${syncingCount} 位创作者同步中`} />
            )}
            {unanalyzedCount !== null && (
              <StatusLine color="var(--warning)" label={`AI 待分析 · 剩余 ${unanalyzedCount} 条`} />
            )}
            {cookieConfigured !== null && (
              <StatusLine
                color={cookieConfigured ? 'var(--success)' : 'var(--warning)'}
                label={cookieConfigured ? 'Cookie 已配置' : 'Cookie 未配置'}
              />
            )}
            {syncingCount === 0 && unanalyzedCount === 0 && cookieConfigured === true && (
              <span className="text-[var(--text-tertiary)]">暂无待处理事项</span>
            )}
          </div>
        </section>
      )}

      <Link
        to="/settings/account"
        title={collapsed ? '设置' : undefined}
        className={`flex h-10 items-center gap-3 rounded-md px-3 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] ${
          location.pathname.startsWith('/settings')
            ? 'bg-[var(--surface-muted)] text-[var(--text-primary)]'
            : ''
        } ${collapsed ? 'justify-center px-0' : ''}`}
      >
        <Settings size={18} strokeWidth={1.8} />
        {!collapsed && <span className="flex-1">设置</span>}
      </Link>

      <VideoDownloadDialog open={quickAddOpen} onOpenChange={setQuickAddOpen} />
    </aside>
  )
}

function StatusLine({ color, label }: { color: string; label: string }): React.JSX.Element {
  const colorClass =
    color === 'var(--accent)'
      ? 'bg-[var(--accent)]'
      : color === 'var(--success)'
        ? 'bg-[var(--success)]'
        : 'bg-[var(--warning)]'
  return (
    <div className="flex items-center gap-2">
      <span className={`h-1.5 w-1.5 rounded-full ${colorClass}`} />
      <span>{label}</span>
    </div>
  )
}
