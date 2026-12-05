import { describe, expect, it } from 'vitest'
import { publishTimeMillis } from './publish-time'

const publishedAt = '2026-11-15T01:00:00.000Z'

describe('platform publication time', () => {
  it('interprets local platform timestamps as Beijing time regardless of Windows timezone', () => {
    expect(publishTimeMillis('2026-11-15 09-00-00')).toBe(Date.parse(publishedAt))
    expect(publishTimeMillis('2026-11-15 09:00:00')).toBe(Date.parse(publishedAt))
  })

  it('uses the explicit timezone in an ISO timestamp', () => {
    expect(publishTimeMillis(publishedAt)).toBe(Date.parse(publishedAt))
    expect(publishTimeMillis('2026-11-15T09:00:00+08:00')).toBe(Date.parse(publishedAt))
  })

  it.each([undefined, '', 'yesterday'])('rejects an unrecognized timestamp %s', (value) => {
    expect(publishTimeMillis(value)).toBeNaN()
  })
})
