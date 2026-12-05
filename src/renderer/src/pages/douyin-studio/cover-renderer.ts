import type { CoverTemplateId } from '../../../../shared/cover-studio'
import { drawDenseCover } from './cover-dense-renderer'
export { prepareCoverTextures } from './cover-dense-renderer'
import {
  distributionImagePresets,
  type DistributionImagePreset
} from '../../../../shared/distribution'

export const coverTemplateNames: Record<CoverTemplateId, string> = {
  editorial: '编辑部头条',
  portrait: '人物访谈',
  notes: '实用手记',
  signal: '数码教程',
  dossier: '圈重点',
  collage: '手账拼贴'
}

type Context = CanvasRenderingContext2D
interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface CoverInput {
  title: string
  subtitle: string
  template: CoverTemplateId
  preset: DistributionImagePreset
  image?: HTMLImageElement | null
  highlights?: readonly string[]
  focus?: { x: number; y: number }
  scale?: number
}
export interface TextLayout {
  lines: string[]
  font: string
  size: number
  lineHeight: number
  height: number
}
export type CoverTextFitter = typeof fitText
type OriginalTemplate = Exclude<CoverTemplateId, 'dossier' | 'collage'>

const serif = '"Songti SC", "STSong", "Noto Serif CJK SC", "SimSun", Georgia, serif'
const sans =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Heiti SC", system-ui, sans-serif'
const palette = {
  editorial: { paper: '#f5f1e8', title: '#141414', detail: '#3f3a34', accent: '#bc2e20' },
  portrait: { paper: '#0b0f16', title: '#ffffff', detail: '#f3c98b', accent: '#f3c98b' },
  notes: { paper: '#fffcf2', title: '#172b24', detail: '#1b4a3a', accent: '#1f5e4b' },
  signal: { paper: '#0b101b', title: '#f8fafc', detail: '#0b101b', accent: '#22d3ee' }
}
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const words = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const closingPunctuation = /^[，、。！？；：）》】」』〕〉〗〙…％,.!?;:%)\]}’”]/u
const openingPunctuation = /[（《【「『〔〈〖〘([{‘“]$/u
const softBreak = /[，、。！？；：,.!?;:]$/u
const latin = /^[\p{Script=Latin}\p{Number}_]$/u

function textWidth(ctx: Context, text: string): number {
  const metrics = ctx.measureText(text)
  return Math.max(metrics.width, metrics.actualBoundingBoxRight)
}

function wrapText(ctx: Context, text: string, width: number, maxLines: number): string[] | null {
  const lines: string[] = []
  for (const paragraph of text.split(/\r\n?|\n/u)) {
    const units = Array.from(segmenter.segment(paragraph), ({ segment }) => segment)
    if (!units.length) lines.push('')
    for (let start = 0; start < units.length; ) {
      if (lines.length === maxLines) return null
      let line = ''
      let end = start
      let naturalEnd = start
      let punctuationAt = start
      while (end < units.length) {
        const candidate = line + units[end]
        if (textWidth(ctx, candidate) > width) break
        line = candidate
        end++
        const next = units[end]
        if (!next) break
        if (closingPunctuation.test(next) || openingPunctuation.test(line)) continue
        if (softBreak.test(line) && textWidth(ctx, line) >= width * 0.57) punctuationAt = end
        if (!latin.test(units[end - 1]) || !latin.test(next)) naturalEnd = end
      }
      if (end === start) return null
      if (end < units.length) {
        const meaningfulBreak =
          textWidth(ctx, units.slice(start, naturalEnd).join('')) >= width * 0.42
        if (punctuationAt > start) end = punctuationAt
        else if (
          meaningfulBreak ||
          closingPunctuation.test(units[end]) ||
          openingPunctuation.test(line)
        ) {
          end = naturalEnd > start ? naturalEnd : end
        }
      }
      const wrapped = units.slice(start, end).join('')
      lines.push(end < units.length ? wrapped.trimEnd() : wrapped)
      start = end
      while (units[start] && /[^\S\r\n]/u.test(units[start])) start++
    }
  }
  return lines.length <= maxLines ? lines : null
}

function wrapNatural(ctx: Context, text: string, width: number, maxLines: number): string[] | null {
  const paragraphs = text.split(/\r\n?|\n/u)
  const lines: string[] = []
  for (const [index, paragraph] of paragraphs.entries()) {
    const budget = maxLines - lines.length - (paragraphs.length - 1 - index)
    if (budget < 1 || textWidth(ctx, paragraph) > width * (budget + 0.25)) return null
    const units = Array.from(words.segment(paragraph), ({ segment }) => segment)
    if (!units.length) {
      lines.push('')
      continue
    }
    const cache = new Map<string, { lines: string[]; cost: number } | null>()
    function solve(start: number, remaining: number): { lines: string[]; cost: number } | null {
      if (start === units.length) return { lines: [], cost: 0 }
      if (!remaining) return null
      const key = `${start}/${remaining}`
      if (cache.has(key)) return cache.get(key) ?? null
      let best: { lines: string[]; cost: number } | null = null
      for (let end = start + 1; end <= units.length; end++) {
        const last = end === units.length
        const raw = units.slice(start, end).join('')
        const line = last ? raw : raw.trimEnd()
        const measured = textWidth(ctx, line)
        if (measured > width) break
        if (!last && !line.trim()) continue
        let next = end
        while (units[next] && /^\s+$/u.test(units[next])) next++
        if (
          next < units.length &&
          (closingPunctuation.test(units[next]) || openingPunctuation.test(line))
        )
          continue
        const suffix = solve(next, remaining - 1)
        if (!suffix) continue
        const meaningful = line.replace(/[\p{P}\s]/gu, '')
        if (start > 0 && Array.from(segmenter.segment(meaningful)).length < 2) continue
        const slack = 1 - measured / width
        const clause = !last && softBreak.test(line) ? 0.42 : 0
        const cost = 3 + slack * slack - clause + suffix.cost
        if (!best || cost < best.cost) best = { lines: [line, ...suffix.lines], cost }
      }
      cache.set(key, best)
      return best
    }
    const result = solve(0, budget)
    if (!result) return null
    lines.push(...result.lines)
  }
  return lines
}

function fitText(
  ctx: Context,
  text: string,
  width: number,
  maximum: number,
  minimum: number,
  maxLines: number,
  family: string,
  weight: number,
  leading: number,
  maxHeight = Infinity,
  natural = false
): TextLayout | null {
  if (!text) return { lines: [], font: '', size: 0, lineHeight: 0, height: 0 }
  const manualLines = text.split(/\r\n?|\n/u).length
  const preferred = natural ? Math.max(2, manualLines) : manualLines
  const limits = preferred > 1 && preferred < maxLines ? [preferred, maxLines] : [maxLines]
  for (const wrap of natural ? [wrapNatural, wrapText] : [wrapText]) {
    for (const limit of limits) {
      for (let size = Math.round(maximum); size >= Math.ceil(minimum); size--) {
        const font = `${weight} ${size}px ${family}`
        ctx.font = font
        const lines = wrap(ctx, text, width, limit)
        if (!lines) continue
        const lineHeight = size * leading
        const height = lines.length * lineHeight
        if (height <= maxHeight) return { lines, font, size, lineHeight, height }
      }
    }
  }
  return null
}

function roundBox(ctx: Context, box: Box, radius: number, fill: string, stroke?: string): void {
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.w, box.h, radius)
  ctx.fillStyle = fill
  ctx.fill()
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
}

function glow(ctx: Context, x: number, y: number, rx: number, ry: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  light.addColorStop(0, color)
  light.addColorStop(1, 'transparent')
  ctx.fillStyle = light
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

function background(
  ctx: Context,
  template: OriginalTemplate,
  w: number,
  h: number,
  unit: number
): void {
  ctx.fillStyle = palette[template].paper
  ctx.fillRect(0, 0, w, h)
  if (template === 'portrait') {
    const shade = ctx.createLinearGradient(0, 0, w * 0.32, h)
    shade.addColorStop(0, '#1b2330')
    shade.addColorStop(0.58, '#101620')
    shade.addColorStop(1, '#0a0e15')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, w, h)
    glow(ctx, w * 0.78, h * 0.18, w * 0.47, h * 0.25, 'rgba(201, 129, 73, 0.19)')
    return
  }
  if (template === 'signal') {
    glow(ctx, w * 0.85, h * 0.1, w * 0.42, h * 0.32, 'rgba(34, 211, 238, 0.22)')
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)'
    for (let y = 37 * unit; y < h; y += 76 * unit) {
      for (let x = 37 * unit; x < w; x += 76 * unit) {
        ctx.beginPath()
        ctx.arc(x, y, 3 * unit, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  if (template === 'notes') {
    ctx.fillStyle = 'rgba(31, 94, 75, 0.095)'
    for (let x = 0; x < w; x += 85 * unit) ctx.fillRect(x, 0, 2 * unit, h)
    for (let y = 0; y < h; y += 85 * unit) ctx.fillRect(0, y, w, 2 * unit)
  }
  if (template === 'editorial' || template === 'notes') {
    ctx.lineWidth = 3 * unit
    ctx.strokeStyle = template === 'editorial' ? '#e4dac9' : '#e7dfc6'
    ctx.strokeRect(1.5 * unit, 1.5 * unit, w - 3 * unit, h - 3 * unit)
  }
}

function drawPhoto(
  ctx: Context,
  image: HTMLImageElement,
  box: Box,
  template: OriginalTemplate,
  unit: number
): void {
  const w = image.naturalWidth
  const h = image.naturalHeight
  if (!w || !h) throw new Error('封面素材未能解码，请重新选择图片。')
  const ratio = Math.min(box.w / w, box.h / h)
  const fitW = w * ratio
  const fitH = h * ratio
  const paper = palette[template].paper
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.w, box.h, 24 * unit)
  ctx.clip()
  ctx.fillStyle = paper
  ctx.fillRect(box.x, box.y, box.w, box.h)

  // The soft panel fills the aspect-ratio gap. The visible source is uncropped.
  const backdrop = Math.max(box.w / w, box.h / h)
  const backW = w * backdrop
  const backH = h * backdrop
  ctx.globalAlpha = 0.44
  ctx.filter = `blur(${28 * unit}px)`
  ctx.drawImage(image, box.x + (box.w - backW) / 2, box.y + (box.h - backH) / 2, backW, backH)
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  ctx.drawImage(image, box.x + (box.w - fitW) / 2, box.y + (box.h - fitH) / 2, fitW, fitH)
  ctx.restore()
}

function drawWave(ctx: Context, box: Box, unit: number): void {
  ctx.lineWidth = 3 * unit
  roundBox(ctx, box, 39 * unit, '#101827', 'rgba(56, 189, 248, 0.38)')
  const steps = [0.18, 0.26, 0.15, 0.51, 0.4, 0.72, 0.66, 0.83]
  const points = steps.map((level, index) => ({
    x: box.x + box.w * (0.063 + (index / (steps.length - 1)) * 0.874),
    y: box.y + box.h * (0.8 - level * 0.7)
  }))
  const trace = new Path2D()
  points.forEach(({ x, y }, index) => (index ? trace.lineTo(x, y) : trace.moveTo(x, y)))
  const wash = new Path2D(trace)
  wash.lineTo(points[points.length - 1].x, box.y + box.h * 0.92)
  wash.lineTo(points[0].x, box.y + box.h * 0.92)
  wash.closePath()
  const fade = ctx.createLinearGradient(0, box.y, 0, box.y + box.h)
  fade.addColorStop(0, 'rgba(34, 211, 238, 0.28)')
  fade.addColorStop(1, 'rgba(34, 211, 238, 0)')
  ctx.fillStyle = fade
  ctx.fill(wash)
  ctx.lineWidth = 8 * unit
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#22d3ee'
  ctx.stroke(trace)
  for (const index of [5, 7]) {
    ctx.fillStyle = index === 5 ? '#fb923c' : '#22d3ee'
    ctx.beginPath()
    ctx.arc(points[index].x, points[index].y, 12 * unit, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawCover(canvas: HTMLCanvasElement, input: CoverInput): void {
  const { title, subtitle, template, preset, image, scale = 1 } = input
  if (!title.trim()) throw new Error('请先填写封面主标题。')
  if (!Number.isFinite(scale) || scale <= 0 || scale > 1) throw new Error('封面预览缩放比例无效。')
  const { width: w, height: h } = distributionImagePresets[preset]
  if (template === 'dossier' || template === 'collage') {
    drawDenseCover(canvas, { ...input, template, w, h, scale }, fitText)
    return
  }
  const colors = palette[template]
  const wide = w > h
  const wideInterview = wide && image && template === 'portrait'
  const unit = Math.min(w, h) / 1080
  const x = Math.round(0.07 * (wide ? h : w))
  const right = w - x
  const bottom = h - x
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前窗口无法绘制封面。')

  const photo: Box | null = image
    ? wide
      ? { x: w * 0.59, y: x, w: right - w * 0.59, h: h - 2 * x }
      : { x, y: 0.124 * h, w: w - 2 * x, h: 0.42 * h }
    : null
  const wave: Box | null =
    template === 'signal' && !image
      ? wide
        ? { x: w * 0.64, y: h * 0.56, w: right - w * 0.64, h: h * 0.29 }
        : { x, y: h * 0.727, w: w - 2 * x, h: h * 0.22 }
      : null
  const textRight = wide ? (photo?.x ?? wave?.x ?? right) : right
  const textWidthLimit = textRight - x - (wide && (photo || wave) ? x * 0.75 : 0) - 5 * unit
  const hasSubtitle = Boolean(subtitle.trim())
  const subtitleInset = (template === 'portrait' ? 88 : template === 'signal' ? 68 : 0) * unit
  const label = fitText(
    ctx,
    hasSubtitle ? subtitle : '',
    textWidthLimit - subtitleInset,
    61 * unit,
    36 * unit,
    3,
    sans,
    700,
    1.43
  )
  if (!label) throw new Error('副标题在当前画幅放不下，请缩短文字或减少换行。')
  const gap = !hasSubtitle ? 0 : (template === 'editorial' ? 48 : 26) * unit
  const extraTop = (template === 'editorial' ? 86 : 0) * unit
  const extraBottom = (template === 'signal' && hasSubtitle ? 20 : 0) * unit
  let topLimit = h * 0.16
  if (!wide && photo) topLimit = photo.y + photo.h + 0.037 * h
  if (wideInterview) topLimit = x
  const bottomLimit = !wide && wave ? wave.y - 0.04 * h : bottom
  const titleMaxLines = photo || wide || h > w * 1.5 ? 4 : 3
  const titleMaximum = (template === 'signal' ? 107 : template === 'notes' ? 124 : 115) * unit
  const leading = template === 'notes' ? 1.28 : 1.24
  const maxTitleHeight = bottomLimit - topLimit - label.height - gap - extraTop - extraBottom
  const heading = fitText(
    ctx,
    title,
    textWidthLimit,
    titleMaximum,
    58 * unit,
    titleMaxLines,
    template === 'editorial' ? serif : sans,
    template === 'editorial' ? 700 : 900,
    leading,
    maxTitleHeight
  )
  if (!heading) throw new Error('主标题在当前画幅放不下，请缩短文字或减少换行。')

  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const renderScale = Math.min(canvas.width / w, canvas.height / h)
  ctx.fillStyle = colors.paper
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0)
  ctx.imageSmoothingQuality = 'high'
  ctx.textBaseline = 'alphabetic'
  background(ctx, template, w, h, unit)
  if (photo && image) drawPhoto(ctx, image, photo, template, unit)
  if (wave) drawWave(ctx, wave, unit)
  if (template === 'editorial' && (!wide || photo)) {
    const ruleWidth = wide ? textWidthLimit : right - x
    ctx.fillStyle = colors.title
    ctx.fillRect(x, x, ruleWidth, 11 * unit)
    ctx.fillRect(x, x + 37 * unit, ruleWidth, 4 * unit)
  }
  if (template === 'notes' || template === 'signal') {
    if (template === 'notes') {
      roundBox(ctx, { x, y: x, w: 195 * unit, h: 44 * unit }, 14 * unit, colors.accent)
    } else {
      for (const [index, color] of ['#22d3ee', '#fb923c', '#334155'].entries()) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x + (14 + 44 * index) * unit, x + 13 * unit, 13 * unit, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  const textHeight = heading.height + label.height + gap + extraBottom
  const desiredTop =
    template === 'portrait' && !wide
      ? bottomLimit - textHeight
      : wide
        ? h * 0.48 - textHeight / 2
        : photo
          ? topLimit + (bottomLimit - topLimit - textHeight) * 0.27
          : h * (template === 'signal' ? 0.39 : template === 'notes' ? 0.5 : 0.54) - textHeight / 2
  const y = wideInterview
    ? topLimit
    : Math.max(topLimit + extraTop, Math.min(desiredTop, bottomLimit - textHeight))
  if (template === 'editorial' && (!wide || photo)) {
    ctx.fillStyle = colors.accent
    ctx.fillRect(x, y - 60 * unit, 157 * unit, 23 * unit)
  }

  ctx.font = heading.font
  const lastLine = heading.lines.findLastIndex((line) => Boolean(line.trim()))
  heading.lines.forEach((line, index) => {
    const baseline = y + heading.lineHeight * index + heading.size * 0.95
    const highlight =
      index === lastLine && template !== 'portrait'
        ? /((?:\p{Script=Han}\p{Variation_Selector}*){2,})[\p{P}\s]*$/u.exec(line)
        : null
    const word = highlight?.[1] ?? ''
    const count = template === 'notes' ? 3 : 2
    const units = Array.from(segmenter.segment(word), ({ segment }) => segment)
    const colored = units.length >= count ? units.slice(-count).join('') : ''
    const from = colored && highlight ? highlight.index + word.length - colored.length : 0
    const markX = colored ? x + ctx.measureText(line.slice(0, from)).width : 0
    const markW = colored
      ? ctx.measureText(line.slice(0, from + colored.length)).width + x - markX
      : 0
    if (colored && template === 'notes') {
      ctx.fillStyle = 'rgba(253, 224, 71, 0.83)'
      ctx.fillRect(
        markX - 2 * unit,
        baseline - 0.27 * heading.size,
        markW + 4 * unit,
        heading.size * 0.39
      )
    }
    ctx.fillStyle = colors.title
    ctx.fillText(line, x, baseline)
    if (colored && template !== 'notes') {
      ctx.save()
      ctx.beginPath()
      ctx.rect(markX, baseline - heading.size * 1.3, markW, heading.size * 1.7)
      ctx.clip()
      ctx.fillStyle = colors.accent
      ctx.fillText(line, x, baseline)
      ctx.restore()
    }
  })

  if (!hasSubtitle) return
  const labelY = wideInterview ? bottomLimit - label.height : y + heading.height + gap
  ctx.font = label.font
  if (template === 'signal') {
    roundBox(
      ctx,
      {
        x,
        y: labelY - 4 * unit,
        w: Math.max(...label.lines.map((line) => textWidth(ctx, line))) + subtitleInset,
        h: label.height + extraBottom
      },
      23 * unit,
      '#fb923c'
    )
  }
  if (template === 'editorial' || template === 'portrait') {
    ctx.fillStyle = template === 'editorial' ? colors.title : colors.detail
    if (template === 'editorial') ctx.fillRect(x, labelY - 34 * unit, 155 * unit, 13 * unit)
    else ctx.fillRect(x, labelY + label.size * 0.53, 65 * unit, 7 * unit)
  }
  ctx.fillStyle = colors.detail
  const offset = template === 'signal' ? subtitleInset / 2 : subtitleInset
  label.lines.forEach((line, index) => {
    ctx.fillText(line, x + offset, labelY + label.lineHeight * index + label.size * 1.02)
  })
}
