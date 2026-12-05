import paperUrl from '../../assets/cover-paper.webp?url'
import type { CoverTextFitter, TextLayout } from './cover-renderer'

type Context = CanvasRenderingContext2D
type Box = { x: number; y: number; w: number; h: number }
type Focus = { x: number; y: number }
type DenseInput = {
  template: 'dossier' | 'collage'
  image?: HTMLImageElement | null
  highlights?: readonly string[]
  focus?: Focus
  title: string
  subtitle: string
  w: number
  h: number
  scale: number
}

const ink = '#182544'
const cream = '#fff8e8'
const orange = '#f1542d'
const sans = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
const journal = '"KaiTi", "STKaiti", "Microsoft YaHei", "PingFang SC", serif'
const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
let paper: HTMLImageElement | undefined
let paperReady: Promise<void> | undefined

export function prepareCoverTextures(): Promise<void> {
  paperReady ??= (async () => {
    const texture = new Image()
    texture.src = paperUrl
    try {
      await texture.decode()
    } catch {
      throw new Error('封面纸纹无法加载，请重启应用后重试。')
    }
    paper = texture
  })()
  return paperReady
}

function rect(ctx: Context, box: Box, radii: number, color: string): void {
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.w, box.h, radii)
  ctx.fillStyle = color
  ctx.fill()
}

function inset(box: Box, amount: number): Box {
  return { x: box.x + amount, y: box.y + amount, w: box.w - 2 * amount, h: box.h - 2 * amount }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

function hasOrphan(text: string, layout: TextLayout): boolean {
  if (layout.lines.length < 2 || /\r|\n/u.test(text)) return false
  const last = (layout.lines.at(-1) ?? '').replace(/[\p{P}\s]/gu, '')
  return Array.from(graphemes.segment(last)).length <= 1
}

function fitted(image: HTMLImageElement, box: Box, cover: boolean): Box {
  const ratio = (cover ? Math.max : Math.min)(
    box.w / image.naturalWidth,
    box.h / image.naturalHeight
  )
  const w = image.naturalWidth * ratio
  const h = image.naturalHeight * ratio
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}

function putImage(ctx: Context, image: HTMLImageElement, box: Box): void {
  ctx.drawImage(image, box.x, box.y, box.w, box.h)
}

function copy(ctx: Context, layout: TextLayout, x: number, y: number, color: string): void {
  ctx.fillStyle = color
  ctx.font = layout.font
  layout.lines.forEach((line, row) => {
    ctx.fillText(line, x, y + row * layout.lineHeight + layout.size)
  })
}

function tape(ctx: Context, x: number, y: number, w: number, u: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-0.074)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(-w / 2, -13 * u)
  ctx.lineTo(w / 2, -16 * u)
  ctx.lineTo(w / 2 - 6 * u, 3 * u)
  ctx.lineTo(w / 2, 15 * u)
  ctx.lineTo(-w / 2 + 3 * u, 15 * u)
  ctx.lineTo(-w / 2 + 6 * u, 4 * u)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function backdrop(ctx: Context, image: HTMLImageElement, box: Box, u: number): void {
  ctx.fillStyle = '#222a39'
  ctx.fillRect(box.x, box.y, box.w, box.h)
  ctx.save()
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.w, box.h)
  ctx.clip()
  ctx.globalAlpha = 0.55
  ctx.filter = `blur(${18 * u * ctx.getTransform().a}px)`
  putImage(ctx, image, fitted(image, box, true))
  ctx.restore()
}

function printFrame(ctx: Context, image: HTMLImageElement, box: Box, u: number): void {
  ctx.save()
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2)
  ctx.rotate(-0.024)
  const print = { x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h }
  ctx.shadowColor = '#3d2b3b38'
  ctx.shadowOffsetY = 6 * u
  ctx.shadowBlur = 10 * u
  rect(ctx, print, 5 * u, '#fffdfa')
  ctx.shadowColor = 'transparent'
  const opening = inset(print, 20 * u)
  opening.h -= 9 * u
  backdrop(ctx, image, opening, u)
  putImage(ctx, image, fitted(image, opening, false))
  ctx.restore()
  tape(ctx, box.x + box.w * 0.52, box.y + 3 * u, Math.min(box.w * 0.33, 155 * u), u, '#d7ebe2e8')
}

function detailFrame(
  ctx: Context,
  image: HTMLImageElement,
  frame: Box,
  loupe: Box,
  u: number,
  focus?: Focus
): void {
  const opening = inset(frame, 4 * u)
  rect(ctx, frame, 7 * u, '#737782')
  backdrop(ctx, image, opening, u)
  const shown = fitted(image, opening, false)
  putImage(ctx, image, shown)

  const view = inset(loupe, 4 * u)
  const ratio = view.w / view.h
  const cropW = Math.min(image.naturalWidth * 0.31, image.naturalHeight * 0.26 * ratio)
  const cropH = cropW / ratio
  const portrait = image.naturalWidth < image.naturalHeight
  const fx = focus && Number.isFinite(focus.x) ? focus.x : portrait ? 0.54 : 0.7
  const fy = focus && Number.isFinite(focus.y) ? focus.y : portrait ? 0.43 : 0.47
  const centerX = clamp(fx * image.naturalWidth, cropW / 2, image.naturalWidth - cropW / 2)
  const centerY = clamp(fy * image.naturalHeight, cropH / 2, image.naturalHeight - cropH / 2)
  const px = shown.x + (centerX / image.naturalWidth) * shown.w
  const py = shown.y + (centerY / image.naturalHeight) * shown.h
  const rx = ((cropW / image.naturalWidth) * shown.w) / 2
  const ry = ((cropH / image.naturalHeight) * shown.h) / 2
  const pinX = loupe.x + loupe.w * 0.5
  const pinY = loupe.y + loupe.h * 0.5
  const distance = Math.hypot(pinX - px, pinY - py) || 1
  const dx = (pinX - px) / distance
  const dy = (pinY - py) / distance
  const radius = 1 / (Math.hypot(dx / rx, dy / ry) || 1)
  ctx.save()
  ctx.strokeStyle = orange
  ctx.lineWidth = 4.5 * u
  ctx.setLineDash([12 * u, 7 * u])
  ctx.beginPath()
  ctx.moveTo(px + dx * radius, py + dy * radius)
  ctx.lineTo(pinX, pinY)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2)
  ctx.lineWidth = 8 * u
  ctx.strokeStyle = cream
  ctx.stroke()
  ctx.lineWidth = 4.5 * u
  ctx.strokeStyle = orange
  ctx.stroke()
  ctx.restore()

  rect(ctx, loupe, 8 * u, orange)
  ctx.drawImage(
    image,
    centerX - cropW / 2,
    centerY - cropH / 2,
    cropW,
    cropH,
    view.x,
    view.y,
    view.w,
    view.h
  )
}

function paintTitle(
  ctx: Context,
  layout: TextLayout,
  x: number,
  y: number,
  u: number,
  collage: boolean
): void {
  ctx.font = layout.font
  const lineIndex = layout.lines.findLastIndex((line) => Boolean(line.trim()))
  const base = collage ? '#281e34' : cream
  const accent = collage ? '#aa3921' : '#ff7952'
  layout.lines.forEach((line, index) => {
    const baseline = y + index * layout.lineHeight + layout.size
    const suffix =
      index === lineIndex
        ? /((?:\p{Script=Han}\p{Variation_Selector}*){2}|[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}_-]*)[\p{P}\s]*$/u.exec(
            line
          )
        : null
    ctx.fillStyle = base
    if (suffix) {
      const full = ctx.measureText(line).width
      const start = ctx.measureText(line.slice(0, suffix.index)).width
      const end = ctx.measureText(line.slice(0, suffix.index + suffix[1].length)).width
      const paint = ctx.createLinearGradient(x, 0, x + full, 0)
      paint.addColorStop(0, base)
      paint.addColorStop(clamp(start / full, 0, 1), base)
      paint.addColorStop(clamp(start / full, 0, 1), accent)
      paint.addColorStop(clamp(end / full, 0, 1), accent)
      paint.addColorStop(clamp(end / full, 0, 1), base)
      ctx.beginPath()
      ctx.moveTo(x + start - u, baseline + 12 * u)
      ctx.quadraticCurveTo(
        x + (start + end) / 2,
        baseline + 14 * u,
        x + end + 4 * u,
        baseline + 5 * u
      )
      ctx.lineCap = 'round'
      ctx.strokeStyle = orange
      ctx.lineWidth = (collage ? 6 : 8) * u
      ctx.stroke()
      ctx.fillStyle = paint
    }
    ctx.fillText(line, x, baseline)
  })
}

function paintPoints(
  ctx: Context,
  points: TextLayout[],
  box: Box,
  gap: number,
  pad: number,
  u: number,
  collage: boolean
): void {
  const height =
    points.reduce((sum, point) => sum + point.height + 2 * pad, 0) + gap * (points.length - 1)
  let y = box.y + (box.h - height) * (collage ? 0.54 : 0.95)
  if (!collage && points.length) rect(ctx, { ...box, y, h: height }, 8 * u, '#fcf6ea')
  points.forEach((point, i) => {
    const h = point.height + 2 * pad
    ctx.save()
    if (collage) {
      ctx.translate(box.x + box.w / 2, y + h / 2)
      ctx.rotate((i % 2 === 0 ? 1 : -1) * 0.021)
      ctx.translate(-box.x - box.w / 2, -y - h / 2)
      ctx.shadowColor = '#34264828'
      ctx.shadowOffsetY = 4 * u
      ctx.shadowBlur = 8 * u
      rect(ctx, { ...box, y, h }, 5 * u, ['#ebe1f4', '#d9ece6', '#fff7df'][i])
      ctx.shadowColor = 'transparent'
      if (i % 2 === 0) tape(ctx, box.x + box.w * 0.76, y, 65 * u, u, '#e8c984d9')
    } else {
      if (i) {
        ctx.save()
        ctx.strokeStyle = '#18254450'
        ctx.lineWidth = 2 * u
        ctx.setLineDash([7 * u, 5 * u])
        ctx.beginPath()
        ctx.moveTo(box.x + pad, y)
        ctx.lineTo(box.x + box.w - pad, y)
        ctx.stroke()
        ctx.restore()
      }
      rect(ctx, { x: box.x + pad, y: y + 0.65 * pad, w: 5 * u, h: h - 1.3 * pad }, 2 * u, orange)
    }
    copy(ctx, point, box.x + (collage ? pad : 2 * pad), y + pad, ink)
    ctx.restore()
    y += h + gap
  })
}

export function drawDenseCover(
  canvas: HTMLCanvasElement,
  input: DenseInput,
  fit: CoverTextFitter
): void {
  const { template, w, h, title, subtitle, image, scale } = input
  const collage = template === 'collage'
  if (collage && !paper) throw new Error('手账纸纹尚未准备好，请稍后再预览。')
  if (image && (!image.naturalWidth || !image.naturalHeight))
    throw new Error('封面素材未能解码，请重新选择。')
  const texts = (input.highlights ?? []).filter((value) => value.trim())
  if (texts.length > 3) throw new Error('封面最多排版 3 条正文要点，请合并或缩短要点。')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前窗口无法绘制封面。')
  const wide = w > h
  const u = Math.min(w, h) / 1080
  const pad = 52 * u
  const gap = 28 * u
  const innerW = w - pad * 2
  const innerH = h - pad * 2
  const leftW = image && wide ? innerW * (texts.length ? 0.54 : 0.51) : innerW
  const titleWidth = leftW - 10 * u
  let sub = fit(
    ctx,
    subtitle.trim() ? subtitle : '',
    titleWidth - 54 * u,
    (wide ? 54 : 42) * u,
    31 * u,
    3,
    sans,
    700,
    1.29,
    Infinity,
    true
  )
  if (!sub) throw new Error('副标题在当前画幅放不下，请缩短文字或减少换行。')
  if (hasOrphan(subtitle, sub)) {
    sub =
      fit(
        ctx,
        subtitle,
        titleWidth - 54 * u,
        sub.size - 1,
        31 * u,
        sub.lines.length - 1,
        sans,
        700,
        1.29,
        Infinity,
        true
      ) ?? sub
  }
  const subH = sub.height ? sub.height + 23 * u : 0
  const headerLimit = image && !wide ? innerH * 0.395 : innerH * (texts.length ? 0.61 : 0.85)
  const heading = fit(
    ctx,
    title,
    titleWidth,
    (image ? (wide ? 178 : 155) : 192) * u,
    64 * u,
    4,
    collage ? journal : sans,
    collage ? 800 : 900,
    1.12,
    headerLimit - subH - gap,
    true
  )
  if (!heading) throw new Error('主标题在当前画幅放不下，请缩短文字或减少换行。')
  const headH = heading.height + subH + (subH ? gap : 0)
  const contentY = pad + headH + gap * 1.17
  const contentH = h - pad - contentY
  const pointsGap = collage ? gap * 0.68 : 0
  const pointPad = 17 * u
  const portraitSource = image && image.naturalWidth < image.naturalHeight * 1.05
  const rail = Boolean(portraitSource && !wide && texts.length)
  const pointsW = rail ? innerW * (collage ? 0.4 : 0.38) : leftW
  let pointsH = contentH
  if (image && !wide && !rail) pointsH = contentH * 0.41
  if (rail && !collage) pointsH -= contentH * 0.35
  const pointWidth = pointsW - (collage ? 2 : 3) * pointPad - 4 * u
  const gaps = Math.max(0, texts.length - 1) * pointsGap
  const minPointSize = 33 * u
  let points: TextLayout[] = []
  let stackH = 0
  for (
    let size = Math.round((rail ? 47 : wide ? 58 : 50) * u);
    size >= Math.ceil(minPointSize);
    size--
  ) {
    points = texts.map((item, i) => {
      const layout = fit(
        ctx,
        item,
        pointWidth,
        size,
        minPointSize,
        3,
        sans,
        750,
        1.28,
        Infinity,
        true
      )
      if (!layout) throw new Error(`第 ${i + 1} 条正文要点在当前画幅放不下，请缩短或减少换行。`)
      return hasOrphan(item, layout)
        ? (fit(
            ctx,
            item,
            pointWidth,
            layout.size - 1,
            minPointSize,
            layout.lines.length - 1,
            sans,
            750,
            1.28,
            Infinity,
            true
          ) ?? layout)
        : layout
    })
    stackH = points.reduce((sum, point) => sum + point.height + 2 * pointPad, gaps)
    if (stackH <= pointsH) break
  }
  if (stackH > pointsH) throw new Error('正文要点在当前画幅放不下，请缩短或减少换行。')

  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const s = Math.min(canvas.width / w, canvas.height / h)
  ctx.fillStyle = collage ? '#f6e7ca' : '#101b34'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(s, 0, 0, s, 0, 0)
  ctx.textBaseline = 'alphabetic'
  ctx.imageSmoothingQuality = 'high'
  if (collage && paper) {
    putImage(ctx, paper, fitted(paper, { x: 0, y: 0, w, h }, true))
    ctx.fillStyle = '#fff3d532'
    ctx.fillRect(0, 0, w, h)
  } else {
    const gradient = ctx.createLinearGradient(0, 0, w * 0.44, h)
    gradient.addColorStop(0, '#152447')
    gradient.addColorStop(1, '#0d172e')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
  }
  const freeH = Math.max(0, innerH - headH - stackH - gap * 2)
  const titleY = pad + (wide ? freeH * (texts.length < 2 ? 0.4 : 0.23) : image ? 0 : freeH * 0.26)
  if (collage)
    rect(
      ctx,
      { x: pad - 9 * u, y: titleY - 9 * u, w: leftW + 13 * u, h: heading.height + 25 * u },
      5 * u,
      '#fff2d6b5'
    )
  paintTitle(ctx, heading, pad, titleY, u, collage)
  if (sub.height) {
    ctx.font = sub.font
    const labelW = Math.max(...sub.lines.map((line) => ctx.measureText(line).width)) + 42 * u
    const y = titleY + heading.height + gap
    rect(
      ctx,
      { x: pad, y, w: labelW, h: subH },
      (collage ? 17 : 5) * u,
      collage ? '#d9ece6' : '#432941'
    )
    if (!collage) rect(ctx, { x: pad, y, w: 5 * u, h: subH }, 2 * u, orange)
    copy(ctx, sub, pad + 21 * u, y + 9 * u, collage ? '#164d49' : '#ffdcd0')
  }

  let pointBox: Box = { x: pad, y: h - pad - stackH, w: pointsW, h: stackH }
  if (image) {
    let frame: Box
    const outsideFrame = !collage && (wide || rail || !portraitSource)
    if (wide) {
      frame = { x: pad + leftW + gap, y: pad, w: innerW - leftW - gap, h: innerH }
    } else if (rail) {
      const frameW = innerW - pointsW - gap
      frame = { x: pad, y: contentY, w: frameW, h: contentH }
      pointBox = {
        ...pointBox,
        x: pad + frameW + gap,
        y: contentY + (collage ? 0 : contentH * 0.35),
        h: pointsH
      }
    } else {
      frame = { x: pad, y: contentY, w: innerW, h: contentH - stackH - (texts.length ? gap : 0) }
    }
    if (collage) {
      printFrame(ctx, image, inset(frame, 8 * u), u)
    } else {
      const loupeW = Math.min(frame.w * (wide ? 0.35 : rail ? 0.48 : 0.27), 285 * u)
      const loupeH = loupeW * 0.66
      const loupe = { x: frame.x + frame.w - loupeW, y: frame.y + 8 * u, w: loupeW, h: loupeH }
      if (rail) {
        loupe.x = pointBox.x + pointBox.w - loupeW
        loupe.y = frame.y + frame.h * 0.18
      } else if (!outsideFrame || loupeH > frame.h * 0.3) {
        loupe.y = frame.y + frame.h - loupeH
        frame.h -= loupeH + gap * 0.55
      } else {
        const photo = fitted(image, frame, false)
        const freeRight = frame.x + frame.w - photo.x - photo.w
        if (freeRight >= loupeW + 8 * u) {
          loupe.x -= 5 * u
          if (portraitSource) loupe.y = frame.y + frame.h * 0.36
        } else if (wide && portraitSource && frame.w - loupeW > frame.h * 0.46) {
          loupe.y = frame.y + frame.h * 0.37
          frame.w -= loupeW + gap * 0.45
        } else if (photo.y - frame.y < loupeH + 12 * u) {
          loupe.y = frame.y + frame.h - loupeH
          frame.h -= loupeH + gap * 0.55
        }
      }
      detailFrame(ctx, image, frame, loupe, u, input.focus)
    }
  }
  if (points.length) paintPoints(ctx, points, pointBox, pointsGap, pointPad, u, collage)
}
