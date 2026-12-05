export function publishTimeMillis(value: string | undefined): number {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2})[:-](\d{2})[:-](\d{2})$/.exec(value || '')
  if (match) return Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}+08:00`)
  if (value && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return Date.parse(value)
  return NaN
}
