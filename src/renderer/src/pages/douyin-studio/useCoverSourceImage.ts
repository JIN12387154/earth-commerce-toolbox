import { useEffect, useState } from 'react'
import { errorText } from './studio-state'

export type FrameResult = { image?: HTMLImageElement; error?: string }
export type FrameQueue = (task: () => Promise<void>, background?: boolean) => Promise<void>

export function createLatestFrameQueue(): FrameQueue {
  let running = false
  let latest: (() => Promise<void>) | undefined
  let backgroundTask: (() => Promise<void>) | undefined
  return async (task, background = false) => {
    if (background) backgroundTask = task
    else latest = task
    if (running) return
    running = true
    try {
      while (latest || backgroundTask) {
        const next = latest ?? backgroundTask!
        if (latest) latest = undefined
        else backgroundTask = undefined
        await next()
      }
    } finally {
      running = false
    }
  }
}

export function useCoverSourceImage(
  brandId: string,
  mediaId: string | null,
  timeMs: number | undefined,
  { preview, attempt, frameQueue }: { preview?: boolean; attempt: number; frameQueue?: FrameQueue }
): FrameResult {
  const [localQueue] = useState(createLatestFrameQueue)
  const queue = frameQueue ?? localQueue
  const [cache, setCache] = useState(() => new Map<string, HTMLImageElement>())
  const [result, setResult] = useState<{ key: string; error: string } | null>(null)
  const key = JSON.stringify([brandId, mediaId, timeMs, preview])
  const requestKey = JSON.stringify([key, attempt])
  const cachedImage = cache.get(key)
  useEffect(() => {
    if (!mediaId || cachedImage) return
    let active = true
    const timer = window.setTimeout(
      () => {
        void queue(async () => {
          if (!active) return
          try {
            const url = await window.api.distribution.coverSource({
              brandId,
              mediaId,
              timeMs,
              preview
            })
            if (!active) return
            const image = new Image()
            image.src = url
            await image.decode()
            if (!active) return
            setCache((previous) => {
              const images = new Map(previous).set(key, image)
              const first = images.keys().next().value
              if (first !== undefined && images.size > (preview ? 6 : 2)) images.delete(first)
              return images
            })
          } catch (failure) {
            if (active) setResult({ key: requestKey, error: errorText(failure) })
          }
        })
      },
      preview ? 100 : 25
    )
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [brandId, mediaId, timeMs, preview, key, requestKey, queue, cachedImage])

  return cachedImage ? { image: cachedImage } : result?.key === requestKey ? result : {}
}
