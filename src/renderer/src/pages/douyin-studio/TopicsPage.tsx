import { useCallback, useEffect, useId, useState } from 'react'
import { ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { DouyinTopic, DouyinTopicSearchResult } from '@shared/douyin-studio'
import { dateText, numberText, sourceUrl, useReadRequest, useStudio } from './studio-state'

type Sort = 'likes' | 'latest'
interface TopicSearch {
  keyword: string
  sort: Sort
}
const sortNames = { likes: '7日高赞', latest: '最新发布' }

function readLastSearch(key: string, defaultKeyword: string): TopicSearch {
  try {
    const search = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<TopicSearch> | null
    if (
      typeof search?.keyword === 'string' &&
      search.keyword.trim() &&
      (search.sort === 'likes' || search.sort === 'latest')
    ) {
      return { keyword: search.keyword, sort: search.sort }
    }
  } catch {
    // Use the default when the local search setting cannot be read.
  }
  return { keyword: defaultKeyword, sort: 'likes' }
}

function filmingIdea(topic: DouyinTopic, keyword: string): string {
  const evidence = `${topic.title} ${topic.summary}`
  if (/对比|哪[个款]|区别|测评|横评|平替|实测/.test(evidence)) {
    return `围绕「${keyword}」挑两种做法，在同一场景、同一条件下各拍一次，把评价标准和结果同屏展示。`
  }
  if (/教程|安装|改造|收纳|步骤|技巧|方法|清洁/.test(evidence)) {
    return `把「${keyword}」拍成三镜：先给现场问题，再完整演示关键一步，最后同角度拍前后对比。`
  }
  if (/价格|便宜|贵|平价|预算|元/.test(evidence)) {
    return `围绕「${keyword}」设一个明确预算，拍购买清单、实际使用和一处取舍，价格注明核验日期。`
  }
  return `用「${keyword}」做一次现场演示：先说明要验证的问题，再拍操作和结果，保留一次未达预期的情况。`
}

function SourceSummary({ caption }: { caption: string }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const characters = Array.from(caption.replace(/\s+/g, ' '))
  const truncated = characters.length > 90
  const firstWords = characters.slice(0, 90)
  const sentenceEnd = firstWords.findLastIndex((character) => /[。！？!?；;…]/.test(character))
  const excerpt = firstWords
    .slice(0, sentenceEnd >= 62 ? sentenceEnd + 1 : 90)
    .join('')
    .trimEnd()
  return (
    <p className="dys-muted">
      <strong>来源摘要</strong>{' '}
      <span id={id} className={expanded ? 'dys-preline' : undefined}>
        {truncated && !expanded ? `${excerpt}…` : caption || '平台未提供摘要'}
      </span>
      {truncated && (
        <button
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          className="dys-link ml-2 text-xs"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? '收起摘要' : '展开摘要'}
        </button>
      )}
    </p>
  )
}

export default function TopicsPage(): React.JSX.Element {
  const { api, accountScope, topicKeyword, drafts, saveDraft, removeDraft } = useStudio()
  const storageKey = `earth:douyin-topic-search:${accountScope}`
  const [initialSearch] = useState(() => readLastSearch(storageKey, topicKeyword))
  const [keyword, setKeyword] = useState(initialSearch.keyword)
  const [sort, setSort] = useState<Sort>(initialSearch.sort)
  const [search, setSearch] = useState<TopicSearch>(initialSearch)
  const [result, setResult] = useState<DouyinTopicSearchResult | null>(null)
  const [newTitle, setNewTitle] = useState<string | null>(null)
  const [searched, setSearched] = useState(false)
  const { run, busy, error } = useReadRequest()

  const find = useCallback(
    (value: string, order: Sort): void => {
      const next = { keyword: value.trim(), sort: order }
      if (!next.keyword) return
      setSearch(next)
      setResult(null)
      setSearched(true)
      void run(
        () => api.topics(next),
        (nextResult) => {
          setResult(nextResult)
          try {
            localStorage.setItem(storageKey, JSON.stringify(next))
          } catch {
            // Search results stay usable if local preferences cannot be saved.
          }
        }
      )
    },
    [api, run, storageKey]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => find(initialSearch.keyword, initialSearch.sort), 0)
    return () => window.clearTimeout(timer)
  }, [find, initialSearch])

  const topics = result?.state === 'results' ? result.items : []
  const browserSearch = result?.state === 'browser'

  return (
    <>
      <form
        className="dys-card dys-filter"
        onSubmit={(event) => {
          event.preventDefault()
          find(keyword, sort)
        }}
      >
        <div className="dys-search">
          <Input
            type="search"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            maxLength={120}
            placeholder="输入想查的选题关键词"
            aria-label="选题关键词"
          />
          <Button
            size="sm"
            type="submit"
            disabled={!keyword.trim() || (busy && keyword.trim() === search.keyword)}
          >
            <Search />
            检索
          </Button>
        </div>
        <div className="dys-inline">
          <div className="dys-segment" role="group" aria-label="结果排序">
            {(Object.keys(sortNames) as Sort[]).map((order) => (
              <button
                key={order}
                aria-pressed={sort === order}
                type="button"
                onClick={() => {
                  if (order === sort) return
                  setSort(order)
                  find(search.keyword, order)
                }}
              >
                {sortNames[order]}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => find(search.keyword, search.sort)}
          >
            <RefreshCw />
            刷新
          </Button>
        </div>
      </form>
      <div className="dys-topics-grid">
        <section aria-label="选题结果" className="dys-stack" aria-busy={busy}>
          <p className="dys-meta">
            当前检索「{search.keyword}」{browserSearch ? '' : ` · ${sortNames[search.sort]}`}
          </p>
          {error && (
            <p role="alert" className="dys-card dys-error">
              检索失败。{error}
            </p>
          )}
          {(busy || !searched) && (
            <p role="status" className="dys-card dys-empty">
              正在检索抖音作品…
            </p>
          )}
          {browserSearch ? (
            <div className="dys-card space-y-2" role="status">
              <p>当前抖音官方 CLI 未开放视频搜索。可在抖音网页继续搜索此关键词。</p>
              <a
                className="dys-link inline-flex items-center gap-1"
                href={`https://www.douyin.com/search/${encodeURIComponent(search.keyword.toWellFormed())}?type=video`}
                target="_blank"
                rel="noopener noreferrer"
              >
                在抖音搜索 <ExternalLink aria-hidden="true" />
              </a>
            </div>
          ) : result?.state === 'results' && topics.length === 0 ? (
            <p className="dys-card dys-empty">
              没有找到与「{search.keyword}」匹配的作品。可以更换关键词或点击刷新。
            </p>
          ) : null}
          {topics.map((topic) => {
            const url = sourceUrl(topic.url)
            const title = topic.title || '未提供作品标题'
            const draftTitle = topic.title ? `${search.keyword} · ${title}` : search.keyword
            const basis = filmingIdea(topic, search.keyword)
            const caption = topic.summary?.trim() || ''
            const saved = drafts.some((draft) => draft.id === `topic:${topic.id}`)
            return (
              <article key={topic.id} className="dys-card dys-topic">
                <div className="dys-source-row">
                  <div className="dys-inline dys-muted">
                    <strong>
                      {topic.author ? `@${topic.author.replace(/^@+/, '')}` : '作者未提供'}
                    </strong>
                    <span>{dateText(topic.publishedAt)}</span>
                    {url && (
                      <a className="dys-link" href={url} target="_blank" rel="noreferrer">
                        查看原视频出处 <ExternalLink />
                      </a>
                    )}
                  </div>
                  <span className="dys-likes">
                    点赞 <strong>{numberText(topic.likes)}</strong>
                  </span>
                </div>
                <h2 className="line-clamp-2" title={title}>
                  {title}
                </h2>
                <SourceSummary caption={caption} />
                <p className="dys-basis">
                  <strong>可拍方向</strong> {basis}
                </p>
                <div className="dys-between">
                  <span className="dys-meta">
                    抖音搜索 · {sortNames[search.sort]} ·{' '}
                    {caption ? '按标题与摘要提议' : '按标题与关键词提议'}
                  </span>
                  <Button
                    size="sm"
                    disabled={saved}
                    onClick={() =>
                      saveDraft({
                        id: `topic:${topic.id}`,
                        title: draftTitle,
                        basis: `${basis} 来源：抖音${sortNames[search.sort]}，点赞 ${numberText(topic.likes)}。`,
                        url
                      })
                    }
                  >
                    <Plus />
                    {saved ? '已加入草稿' : '加入选题草稿'}
                  </Button>
                </div>
              </article>
            )
          })}
        </section>
        <aside className="dys-stack">
          <section className="dys-card">
            <div className="dys-between">
              <h2>选题草稿</h2>
              <Button size="sm" variant="outline" onClick={() => setNewTitle('')}>
                新建草稿
              </Button>
            </div>
            {newTitle !== null && (
              <form
                className="dys-stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  const title = newTitle.trim()
                  if (!title) return
                  saveDraft({ id: `manual:${crypto.randomUUID()}`, title, basis: '手动添加' })
                  setNewTitle(null)
                }}
              >
                <Input
                  value={newTitle}
                  maxLength={120}
                  onChange={(event) => setNewTitle(event.target.value)}
                  aria-label="草稿标题"
                  placeholder="填写选题标题"
                  autoFocus
                />
                <div className="dys-inline">
                  <Button type="submit" size="sm" disabled={!newTitle.trim()}>
                    保存草稿
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNewTitle(null)}>
                    取消
                  </Button>
                </div>
              </form>
            )}
            {!drafts.length && <p className="dys-muted">当前账号还没有本机选题草稿。</p>}
            {drafts.map((draft) => (
              <article className="dys-draft" key={draft.id}>
                <strong>{draft.title}</strong>
                <p className="dys-muted">{draft.basis}</p>
                <div className="dys-between">
                  {sourceUrl(draft.url) && (
                    <a
                      className="dys-link"
                      href={sourceUrl(draft.url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      查看来源 <ExternalLink />
                    </a>
                  )}
                  <Button
                    className="ml-auto"
                    size="sm"
                    variant="ghost"
                    onClick={() => removeDraft(draft.id)}
                    aria-label={`移除选题草稿 ${draft.title}`}
                  >
                    <Trash2 />
                    移除
                  </Button>
                </div>
              </article>
            ))}
          </section>
          <section className="dys-card dys-callout">
            <h2>投稿</h2>
            <p>选择本机作品，核对抖音账号、标题与可见范围。</p>
            <Button asChild size="sm" variant="outline">
              <Link to="/douyin-ops/publish">前往投稿</Link>
            </Button>
          </section>
        </aside>
      </div>
    </>
  )
}
