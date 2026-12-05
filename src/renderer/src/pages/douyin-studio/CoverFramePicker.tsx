import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CoverRecipe } from '@shared/cover-studio'
import type { DistributionAPI } from '@shared/distribution'
import { errorText } from './studio-state'
import type { FrameQueue, FrameResult } from './useCoverSourceImage'

type VideoInfo = Awaited<ReturnType<DistributionAPI['coverVideoInfo']>>
type FocusPoint = NonNullable<CoverRecipe['focus']>
type FocusControl = { point?: FocusPoint; disabled: boolean; change(point?: FocusPoint): void }

function timeLabel(timeMs: number): string {
  const minutes = Math.floor(timeMs / 60000)
  const seconds = ((timeMs % 60000) / 1000).toFixed(3)
  return `${String(minutes).padStart(2, '0')}:${seconds.padStart(6, '0')}`
}

export function CoverSourcePicture({
  image,
  focus
}: {
  image: HTMLImageElement
  focus?: FocusControl
}): React.JSX.Element {
  const instructions = useId()
  const picture = (
    <img className="cover-source-picture" src={image.src} alt="原始画面" draggable={false} />
  )
  if (!focus) return picture
  const clamp = (value: number): number => Math.min(1, Math.max(0, value))
  const point = focus.point ?? { x: 0.5, y: 0.5 }
  return (
    <div className="cover-source-focus">
      <button
        type="button"
        className="cover-source-focus-image"
        style={{
          width: `min(100%, calc(var(--cover-source-height) * ${image.naturalWidth / image.naturalHeight}))`
        }}
        aria-label="设置圈重点取景"
        aria-describedby={instructions}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        disabled={focus.disabled}
        onClick={(event) => {
          if (event.detail === 0) {
            if (!focus.point) focus.change(point)
            return
          }
          const box = event.currentTarget.getBoundingClientRect()
          focus.change({
            x: clamp((event.clientX - box.left) / box.width),
            y: clamp((event.clientY - box.top) / box.height)
          })
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.025
          const offsets: Record<string, readonly [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step]
          }
          const offset = offsets[event.key]
          if (!offset) return
          event.preventDefault()
          focus.change({ x: clamp(point.x + offset[0]), y: clamp(point.y + offset[1]) })
        }}
      >
        {picture}
        {focus.point && (
          <span
            className="cover-source-focus-mark"
            aria-hidden="true"
            style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
          />
        )}
      </button>
      <div className="cover-source-focus-help">
        <small id={instructions}>点击原画面设置取景，方向键可微调。</small>
        <span className="sr-only" role="status">
          {focus.point
            ? `取景点：横向 ${Math.round(point.x * 100)}%，纵向 ${Math.round(point.y * 100)}%。`
            : '自动取景。'}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={focus.disabled || !focus.point}
          onClick={() => focus.change()}
        >
          恢复自动取景
        </Button>
      </div>
    </div>
  )
}

export default function CoverFramePicker({
  brandId,
  mediaId,
  confirmedTime,
  time,
  setTime,
  confirm,
  disabled,
  frame: { image, error },
  frameQueue,
  retry,
  focus
}: {
  brandId: string
  mediaId: string
  confirmedTime: number
  time: number
  setTime(time: number): void
  confirm(time: number): void
  disabled: boolean
  frame: FrameResult
  frameQueue: FrameQueue
  retry(): void
  focus?: FocusControl
}): React.JSX.Element {
  const [video, setVideo] = useState<VideoInfo>()
  const [infoError, setInfoError] = useState('')
  const [infoAttempt, setInfoAttempt] = useState(0)
  const [emptyTimeInput, setEmptyTimeInput] = useState(false)
  const [sampleImages, setSampleImages] = useState<Record<number, string>>({})
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      void window.api.distribution.coverVideoInfo({ brandId, mediaId }).then(
        (info) => {
          if (active) setVideo(info)
        },
        (failure) => {
          if (active) setInfoError(errorText(failure))
        }
      )
    }, 100)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [brandId, mediaId, infoAttempt])

  const duration = video?.durationMs
  const step = video?.frameStepMs
  const dirty = confirmedTime !== time
  const locked = disabled || duration === undefined
  const stops = useMemo(
    () =>
      duration && duration >= 400
        ? [0.25, 0.5, 0.75].map((part) => Math.round(duration * part))
        : [],
    [duration]
  )
  useEffect(() => {
    if (!stops.length) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    function schedule(index: number): void {
      const timeMs = stops[index]
      if (!active || timeMs === undefined) return
      timer = setTimeout(() => {
        void frameQueue(async () => {
          if (!active) return
          try {
            const url = await window.api.distribution.coverSource({
              brandId,
              mediaId,
              timeMs,
              preview: true
            })
            if (active) setSampleImages((previous) => ({ ...previous, [timeMs]: url }))
          } catch {
            // The timestamp stays available even when its thumbnail cannot be extracted.
          } finally {
            schedule(index + 1)
          }
        }, true)
      }, 300)
    }
    schedule(0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [brandId, mediaId, stops, frameQueue])
  function seek(input: number): void {
    if (!Number.isFinite(input)) return
    setEmptyTimeInput(false)
    setTime(Math.min(duration ?? Infinity, Math.max(0, Math.round(input))))
  }

  return (
    <div className="cover-frame-picker">
      <div className="cover-frame-picture">
        {image ? (
          <CoverSourcePicture image={image} focus={focus} />
        ) : (
          <span role={error ? 'alert' : 'status'}>{error || '正在读取原始画面…'}</span>
        )}
      </div>
      <div className="cover-frame-controls">
        <div className="cover-frame-summary" aria-live="polite">
          <strong>{timeLabel(time)}</strong>
          <span>
            /{' '}
            {infoError
              ? '总时长不可用'
              : duration === undefined
                ? '正在读取总时长'
                : timeLabel(duration)}
          </span>
          <span>{dirty ? '当前画面未确认' : `已选 ${timeLabel(confirmedTime)}`}</span>
        </div>
        <input
          type="range"
          aria-label="选帧时间轴"
          aria-valuetext={timeLabel(time)}
          min={0}
          max={duration ?? time}
          step={1}
          value={time}
          disabled={locked}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
        <div className="cover-frame-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => seek(0)}
          >
            首帧
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked || !step || !time}
            aria-label="按估算步长后退"
            onClick={() => seek(time - (step ?? 0))}
          >
            −{step ?? '…'} 毫秒
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked || !step || time >= (duration ?? 0)}
            aria-label="按估算步长前进"
            onClick={() => seek(time + (step ?? 0))}
          >
            ＋{step ?? '…'} 毫秒
          </Button>
          <label className="cover-frame-exact">
            时间（毫秒）
            <Input
              type="number"
              inputMode="numeric"
              name="cover-time-ms"
              min={0}
              max={duration}
              step={1}
              value={emptyTimeInput ? '' : time}
              disabled={locked}
              onChange={(event) => {
                if (event.currentTarget.value === '') setEmptyTimeInput(true)
                else seek(event.currentTarget.valueAsNumber)
              }}
              onBlur={() => setEmptyTimeInput(false)}
            />
          </label>
        </div>
        {!!stops.length && (
          <div className="cover-frame-stops" role="group" aria-label="视频抽样时间点">
            {stops.map((point) => (
              <button
                key={point}
                type="button"
                disabled={disabled}
                aria-pressed={time === point}
                onClick={() => seek(point)}
              >
                <span className="cover-frame-stop-thumb" aria-hidden="true">
                  {sampleImages[point] && <img src={sampleImages[point]} alt="" />}
                </span>
                {timeLabel(point)}
              </button>
            ))}
          </div>
        )}
        {step && <small>前后按钮按估算帧间隔移动，变帧率视频可能停在同一帧。</small>}
        {infoError && (
          <div className="cover-studio-error" role="alert">
            {infoError}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setInfoError('')
                setInfoAttempt((attempt) => attempt + 1)
              }}
            >
              重新读取视频
            </Button>
          </div>
        )}
        <div className="cover-frame-actions">
          {error && (
            <Button size="sm" variant="outline" disabled={disabled} onClick={retry}>
              重新读取原始画面
            </Button>
          )}
          {dirty && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => setTime(confirmedTime)}
            >
              回到已确认画面
            </Button>
          )}
          <Button
            className="cover-frame-confirm"
            size="sm"
            disabled={disabled || !image}
            onClick={() => confirm(time)}
          >
            使用这一帧
          </Button>
        </div>
      </div>
    </div>
  )
}
