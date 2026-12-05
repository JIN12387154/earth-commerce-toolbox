const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })

/** Pick complete lines or sentences that can stand on a cover without rewriting the draft. */
export function suggestCoverHighlights(body: string, title: string, subtitle: string): string[] {
  const comparison = (line: string): string => line.replace(/[\s。！？!?；;]+/gu, '')
  const used = new Set([comparison(title), comparison(subtitle)])
  const selected: string[] = []
  for (const paragraph of body.split(/\r?\n/u)) {
    const line = paragraph.trim().replace(/^(?:[-*•]\s+|\d{1,2}[.、）)]\s*)/u, '')
    if (/https?:\/\//iu.test(line)) continue
    for (const phrase of line.match(/[^。！？!?；;]+[。！？!?；;]*/gu) ?? []) {
      const text = phrase.trim()
      const key = comparison(text)
      const length = Array.from(graphemes.segment(text)).length
      if (used.has(key) || length < 3 || length > 24 || /[#@]/u.test(text)) continue
      used.add(key)
      selected.push(text)
      if (selected.length === 3) return selected
    }
  }
  return selected
}
