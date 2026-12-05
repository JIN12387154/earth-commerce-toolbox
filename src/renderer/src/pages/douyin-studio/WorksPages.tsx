import { useEffect, useId, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { DouyinComment, DouyinPage, DouyinWork } from '@shared/douyin-studio'
import { dateText, numberText, sourceUrl, useReadRequest, useStudio } from './studio-state'

function addPage<T extends { id: string }>(
  current: DouyinPage<T> | null,
  next: DouyinPage<T>,
  cursor?: string
): DouyinPage<T> {
  if (!cursor || !current) return next
  const byId = new Map(current.items.map((item) => [item.id, item]))
  for (const item of next.items) byId.set(item.id, item)
  return {
    items: [...byId.values()],
    nextCursor: next.nextCursor === cursor ? null : next.nextCursor
  }
}

function useWorks(): {
  busy: boolean
  error: string
  page: DouyinPage<DouyinWork> | null
  load(cursor?: string): void
} {
  const { api } = useStudio()
  const { run, busy, error } = useReadRequest()
  const [page, setPage] = useState<DouyinPage<DouyinWork> | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => void run(() => api.works(), setPage), 0)
    return () => window.clearTimeout(timer)
  }, [api, run])
  return {
    busy,
    error,
    page,
    load: (cursor) => {
      void run(
        () => api.works(cursor),
        (next) => setPage((current) => addPage(current, next, cursor))
      )
    }
  }
}

function compactTitle(title: string, limit: number): string {
  const characters = Array.from(title.replace(/\s+/g, ' ').trim() || '未提供作品标题')
  return characters.length > limit
    ? `${characters.slice(0, limit).join('').trimEnd()}…`
    : characters.join('')
}

function ReviewWorkTitle({ title }: { title: string }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const abbreviated = compactTitle(title, 48)
  const full = title.trim() || '未提供作品标题'
  const canExpand = abbreviated !== full.replace(/\s+/g, ' ')
  return (
    <>
      <h3 id={id} className={expanded ? 'dys-preline' : undefined}>
        {expanded ? full : abbreviated}
      </h3>
      {canExpand && (
        <button
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          className="dys-link text-xs"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? '收起标题' : '展开标题'}
        </button>
      )}
    </>
  )
}

function nextIdea(works: DouyinWork[]): { basis: string; action: string; work: DouyinWork } | null {
  const comparable = works.filter(
    (work) => work.likes !== null && work.likes > 0 && work.favorites !== null
  )
  if (comparable.length >= 2) {
    const ratio = (work: DouyinWork): number => (work.favorites ?? 0) / (work.likes ?? 1)
    const sorted = [...comparable].sort((a, b) => ratio(b) - ratio(a))
    const highest = sorted[0]
    const lowest = sorted[sorted.length - 1]
    const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
    if (ratio(highest) > ratio(lowest))
      return {
        work: highest,
        basis: `已加载作品中，「${compactTitle(highest.title, 28)}」收藏÷点赞为 ${percent.format(ratio(highest))}（${numberText(highest.favorites)}／${numberText(highest.likes)}），「${compactTitle(lowest.title, 28)}」为 ${percent.format(ratio(lowest))}（${numberText(lowest.favorites)}／${numberText(lowest.likes)}）。这是互动占比，平台未提供播放量。`,
        action: `给「${compactTitle(highest.title, 28)}」拍一条续集：保留原主题，加入一张可截图的步骤或尺寸表。发布后记录同样的收藏÷点赞，比较是否改善。`
      }
  }
  const mostDiscussed = [...works]
    .filter((work) => (work.comments ?? 0) > 0)
    .sort((a, b) => (b.comments ?? 0) - (a.comments ?? 0))[0]
  if (!mostDiscussed) return null
  return {
    work: mostDiscussed,
    basis: `「${compactTitle(mostDiscussed.title, 28)}」有 ${numberText(mostDiscussed.comments)} 条评论，是已加载作品中已知评论数最高的一条。`,
    action:
      '打开该作品评论，选一个能现场实测的问题做短续集。开头引用问题，接着按同一条件实拍过程和结果。'
  }
}

export function ReviewPage(): React.JSX.Element {
  const { page, busy, error, load } = useWorks()
  const { account, drafts, saveDraft } = useStudio()
  const idea = nextIdea(page?.items ?? [])
  const draftId = idea ? `review:${idea.work.id}` : ''
  return (
    <div className="dys-stack">
      <div className="dys-card dys-between">
        <div>
          <h2>我的抖音作品</h2>
          <p className="dys-muted">抖音官方 CLI · 点赞、收藏、评论和分享</p>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => load()}>
          刷新作品
        </Button>
      </div>
      {error && (
        <p role="alert" className="dys-card dys-error">
          作品读取失败。{error}
        </p>
      )}
      {busy && (
        <p className="dys-muted" role="status">
          正在读取作品…
        </p>
      )}
      {!!page?.items.length && (
        <section className="dys-card">
          <h2>下一条怎么拍</h2>
          {idea ? (
            <>
              <p>{idea.action}</p>
              <p className="dys-basis">
                <strong>依据</strong> {idea.basis}
              </p>
              <Button
                className="self-start"
                size="sm"
                disabled={drafts.some((draft) => draft.id === draftId)}
                onClick={() =>
                  saveDraft({
                    id: draftId,
                    title: `${idea.work.title || '作品'}续集`,
                    basis: `${idea.basis} ${idea.action}`,
                    url: sourceUrl(idea.work.url)
                  })
                }
              >
                {drafts.some((draft) => draft.id === draftId) ? '已加入草稿' : '加入选题草稿'}
              </Button>
            </>
          ) : (
            <p className="dys-muted">
              当前作品没有足够的收藏、点赞或评论数据，暂时无法给出数据支持的方向。可加载更多作品补充对比。
            </p>
          )}
        </section>
      )}
      {!!page?.items.length && (
        <section aria-label="作品复盘数据" className="dys-stack" aria-busy={busy}>
          {page.items.map((work) => (
            <article className="dys-card dys-review-work" key={work.id}>
              <div>
                <ReviewWorkTitle title={work.title} />
                <p className="dys-meta">{dateText(work.publishedAt)}</p>
              </div>
              <dl className="dys-metrics">
                {(
                  [
                    ['点赞', work.likes],
                    ['收藏', work.favorites],
                    ['评论', work.comments],
                    ['分享', work.shares]
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{numberText(value)}</dd>
                  </div>
                ))}
              </dl>
              <div className="dys-inline">
                <Button asChild size="sm" variant="outline">
                  <Link
                    to={`/douyin-ops/comments?workId=${encodeURIComponent(work.id)}`}
                    state={{ accountKey: account.accountKey, work }}
                  >
                    查看评论
                  </Link>
                </Button>
                {sourceUrl(work.url) && (
                  <a
                    className="dys-link"
                    href={sourceUrl(work.url)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    原作品 <ExternalLink />
                  </a>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      {page && !page.items.length && (
        <p className="dys-card dys-empty">当前账号暂无可读取的作品。</p>
      )}
      {page?.nextCursor && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={() => {
            if (page.nextCursor) load(page.nextCursor)
          }}
        >
          加载更多作品
        </Button>
      )}
    </div>
  )
}

export function CommentsPage(): React.JSX.Element {
  const { account } = useStudio()
  const { page, busy, error, load } = useWorks()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const workId = params.get('workId')
  const fromReview = location.state as { accountKey?: string; work?: DouyinWork } | null
  const selected =
    page?.items.find((work) => work.id === workId) ??
    (fromReview?.accountKey === account.accountKey && fromReview.work?.id === workId
      ? fromReview.work
      : undefined)
  return (
    <div className="dys-comments-grid">
      <section className="dys-card" aria-busy={busy}>
        <h2>选择作品</h2>
        {error && (
          <p role="alert" className="dys-error">
            作品读取失败。{error}
          </p>
        )}
        {busy && (
          <p role="status" className="dys-muted">
            正在读取作品…
          </p>
        )}
        {page?.items.map((work) => (
          <button
            key={work.id}
            className="dys-work-select"
            type="button"
            aria-pressed={work.id === workId}
            onClick={() => setParams({ workId: work.id })}
          >
            <strong>{work.title || '未提供作品标题'}</strong>
            <span className="dys-meta">评论 {numberText(work.comments)}</span>
          </button>
        ))}
        {page && !page.items.length && <p className="dys-muted">当前账号暂无作品。</p>}
        {page?.nextCursor && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (page.nextCursor) load(page.nextCursor)
            }}
          >
            加载更多作品
          </Button>
        )}
        {error && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => load()}>
            重试读取作品
          </Button>
        )}
      </section>
      {selected ? (
        <CommentFeed
          key={selected.id}
          workId={selected.id}
          title={selected.title || `作品 ${selected.id}`}
          url={sourceUrl(selected.url)}
        />
      ) : (
        <p className="dys-card dys-empty">
          {workId && busy
            ? '正在核对链接指向的作品…'
            : workId
              ? '当前列表未找到这条作品。请从当前账号的作品列表选择，或加载更多作品。'
              : '选择作品后查看评论。'}
        </p>
      )}
    </div>
  )
}

const isQuestion = (text: string): boolean =>
  /[?？]|请问|有没有|能不能|多少|如何|怎么样|怎么|哪里|哪儿|求同款|求链接|可以.{0,14}吗|吗[。！!\s]*$/.test(
    text
  )

function CommentFeed({
  workId,
  title,
  url
}: {
  workId: string
  title: string
  url?: string
}): React.JSX.Element {
  const { api, drafts, saveDraft } = useStudio()
  const { run, busy, error } = useReadRequest()
  const [page, setPage] = useState<DouyinPage<DouyinComment> | null>(null)
  const [questionsOnly, setQuestionsOnly] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => void run(() => api.comments({ workId }), setPage), 0)
    return () => window.clearTimeout(timer)
  }, [api, run, workId])
  function load(cursor?: string): void {
    void run(
      () => api.comments({ workId, cursor }),
      (next) => setPage((current) => addPage(current, next, cursor))
    )
  }
  const comments = page?.items.filter((comment) => !questionsOnly || isQuestion(comment.text)) ?? []
  return (
    <section className="dys-stack" aria-busy={busy} aria-label="作品评论">
      <header className="dys-card dys-between">
        <div>
          <h2>{title}</h2>
          <p className="dys-muted">抖音官方 CLI · 作品评论</p>
        </div>
        <label className="dys-inline">
          <input
            type="checkbox"
            checked={questionsOnly}
            onChange={(event) => setQuestionsOnly(event.target.checked)}
          />
          只看提问
        </label>
      </header>
      {busy && (
        <p className="dys-muted" role="status">
          正在读取评论…
        </p>
      )}
      {error && (
        <div className="dys-card">
          <p className="dys-error" role="alert">
            评论读取失败。{error}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={busy}
            onClick={() => load()}
          >
            重试读取评论
          </Button>
        </div>
      )}
      {page && !comments.length && (
        <p className="dys-card dys-empty">
          {questionsOnly ? '已加载的评论暂无识别到的提问。' : '这条作品暂无可读取的评论。'}
        </p>
      )}
      {comments.map((comment) => {
        const id = `comment:${workId}:${comment.id}`
        const saved = drafts.some((draft) => draft.id === id)
        return (
          <article className="dys-card" key={comment.id}>
            <div className="dys-between">
              <strong>{comment.author || '用户信息未提供'}</strong>
              <span className="dys-meta">
                {dateText(comment.publishedAt)} · 点赞 {numberText(comment.likes)}
              </span>
            </div>
            <p className="dys-preline">{comment.text || '评论内容未提供'}</p>
            {isQuestion(comment.text) && (
              <Button
                className="self-end"
                size="sm"
                variant="outline"
                disabled={saved}
                onClick={() =>
                  saveDraft({
                    id,
                    title: comment.text,
                    basis: `来源于「${title}」的用户评论。拍摄时展示问题、测试条件和结论。`,
                    url
                  })
                }
              >
                {saved ? '已加入草稿' : '把问题加入选题'}
              </Button>
            )}
          </article>
        )
      })}
      {page?.nextCursor && (
        <Button
          className="self-start"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            if (page.nextCursor) load(page.nextCursor)
          }}
        >
          加载更多评论
        </Button>
      )}
    </section>
  )
}
