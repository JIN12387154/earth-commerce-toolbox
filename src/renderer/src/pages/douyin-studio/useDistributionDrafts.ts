import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { DistributionDraft, DistributionDraftInput } from '@shared/distribution'
import { draftInput, freshDraft } from './distribution-form'
import { errorText } from './studio-state'

function readLocalDrafts(key: string): DistributionDraft[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(value))
      return value.filter(
        (item) =>
          item?.id &&
          item.updatedAt &&
          ['video', 'images'].includes(item.kind) &&
          typeof item.title === 'string' &&
          typeof item.body === 'string' &&
          Array.isArray(item.mediaIds) &&
          Array.isArray(item.targets)
      )
  } catch {
    // The main process still has the last saved drafts.
  }
  return []
}

function mergeDrafts(saved: DistributionDraft[], local: DistributionDraft[]): DistributionDraft[] {
  const drafts = new Map(saved.map((draft) => [draft.id, draft]))
  for (const draft of local) drafts.set(draft.id, draft)
  return [...drafts.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function useDistributionDrafts(brandId: string): {
  draft: DistributionDraftInput
  drafts: DistributionDraft[]
  saveState: string
  working: RefObject<DistributionDraftInput>
  initialize(saved: DistributionDraft[]): void
  select(value: DistributionDraftInput): void
  change(value: DistributionDraftInput): void
  persist(value: DistributionDraftInput): Promise<void>
} {
  const api = window.api.distribution
  const localKey = `earth:distribution:pending:${brandId}`
  const activeKey = `earth:distribution:active:${brandId}`
  const [draft, setDraft] = useState<DistributionDraftInput>(freshDraft)
  const [drafts, setDrafts] = useState<DistributionDraft[]>([])
  const [saveState, setSaveState] = useState('')
  const working = useRef(draft)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const pendingWrites = useRef(new Map<string, Promise<unknown>>())
  const initialized = useRef(false)
  const mounted = useRef(true)

  function setWorking(value: DistributionDraftInput): void {
    working.current = value
    setDraft(value)
  }

  const persist = useCallback(
    async (value: DistributionDraftInput): Promise<void> => {
      const currentTimers = timers.current
      clearTimeout(currentTimers.get(value.id))
      currentTimers.delete(value.id)
      const queue = pendingWrites.current
      const save = Promise.resolve(queue.get(value.id))
        .catch(() => undefined)
        .then(() => api.saveDraft({ brandId, draft: value }))
      queue.set(value.id, save)
      if (mounted.current && working.current.id === value.id) setSaveState('正在保存…')
      try {
        const saved = await save
        const local = readLocalDrafts(localKey)
        const pending = local.find(({ id }) => id === saved.id)
        const exact = pending && JSON.stringify(draftInput(pending)) === JSON.stringify(value)
        if (exact) {
          try {
            localStorage.setItem(
              localKey,
              JSON.stringify(local.filter(({ id }) => id !== saved.id))
            )
          } catch {
            // A retained local recovery copy is safe when storage cleanup is unavailable.
          }
        }
        if (mounted.current) {
          setDrafts((previous) => mergeDrafts(previous, [exact ? saved : (pending ?? saved)]))
          if (working.current === value) setSaveState('已保存')
        }
      } catch (failure) {
        if (mounted.current && working.current === value)
          setSaveState(`保存失败 · ${errorText(failure)}`)
        throw failure
      } finally {
        if (queue.get(value.id) === save) queue.delete(value.id)
      }
    },
    [api, brandId, localKey]
  )

  useEffect(() => {
    const currentTimers = timers.current
    mounted.current = true
    return () => {
      mounted.current = false
      for (const timer of currentTimers.values()) window.clearTimeout(timer)
      currentTimers.clear()
      for (const draft of readLocalDrafts(localKey))
        void persist(draftInput(draft)).catch(() => undefined)
    }
  }, [localKey, persist])

  const initialize = useCallback(
    (saved: DistributionDraft[]) => {
      if (initialized.current) return
      initialized.current = true
      const local = readLocalDrafts(localKey)
      const merged = mergeDrafts(saved, local)
      setDrafts(merged)
      let activeId: string | null = null
      try {
        activeId = localStorage.getItem(activeKey)
      } catch {
        /* use the latest draft */
      }
      const active = merged.find(({ id }) => id === activeId) ?? merged[0]
      if (active) setWorking(draftInput(active))
      setSaveState(active ? '已恢复上次稿件' : '')
      for (const draft of local) void persist(draftInput(draft)).catch(() => undefined)
    },
    [activeKey, localKey, persist]
  )

  function select(value: DistributionDraftInput): void {
    setWorking(value)
    setSaveState('')
    try {
      localStorage.setItem(activeKey, value.id)
    } catch {
      /* the drafts remain available */
    }
  }

  function change(value: DistributionDraftInput): void {
    setWorking(value)
    setSaveState('待保存…')
    const local = { ...value, updatedAt: new Date().toISOString() }
    setDrafts((previous) => mergeDrafts(previous, [local]))
    try {
      localStorage.setItem(
        localKey,
        JSON.stringify(mergeDrafts(readLocalDrafts(localKey), [local]))
      )
      localStorage.setItem(activeKey, value.id)
    } catch {
      // Save immediately when a local recovery copy cannot be written.
      void persist(value).catch(() => undefined)
      return
    }
    clearTimeout(timers.current.get(value.id))
    timers.current.set(
      value.id,
      setTimeout(() => void persist(value).catch(() => undefined), 400)
    )
  }

  return { draft, drafts, saveState, working, initialize, select, change, persist }
}
