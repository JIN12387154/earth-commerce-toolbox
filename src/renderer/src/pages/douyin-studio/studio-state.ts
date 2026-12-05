import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { DouyinAccount, DouyinStudioAPI } from '@shared/douyin-studio'

export interface TopicDraft {
  id: string
  title: string
  basis: string
  url?: string
}

export interface StudioContext {
  api: DouyinStudioAPI
  account: DouyinAccount & { accountKey: string }
  accountScope: string
  topicKeyword: string
  drafts: TopicDraft[]
  saveDraft(draft: TopicDraft): void
  removeDraft(id: string): void
}

export function useStudio(): StudioContext {
  return useOutletContext<StudioContext>()
}

export const numberText = (value: number | null): string =>
  value === null ? '未提供' : value.toLocaleString('zh-CN')

export function dateText(value: string | null): string {
  if (!value || Number.isNaN(Date.parse(value))) return '时间未提供'
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function sourceUrl(value?: string): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      ['douyin.com', 'iesdouyin.com'].some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
      ) &&
      !url.username &&
      !url.password
    ) {
      return url.href
    }
  } catch {
    return undefined
  }
  return undefined
}

/** Invalidates unread results on refresh, request replacement or unmount. */
export function useReadRequest(): {
  run: <T>(load: () => Promise<T>, apply: (result: T) => void) => Promise<void>
  busy: boolean
  error: string
} {
  const sequence = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(
    () => () => {
      sequence.current++
    },
    []
  )
  const run = useCallback(async <T>(load: () => Promise<T>, apply: (result: T) => void) => {
    const request = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const result = await load()
      if (sequence.current === request) apply(result)
    } catch (failure) {
      if (sequence.current === request) setError(errorText(failure))
    } finally {
      if (sequence.current === request) setBusy(false)
    }
  }, [])
  return { run, busy, error }
}
