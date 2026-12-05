import { describe, expect, it } from 'vitest'
import { bilibiliPartitionId } from './bilibili-partitions'

describe('Bilibili submission category', () => {
  it('preserves numeric draft categories and recognises previous labelled drafts', () => {
    expect(bilibiliPartitionId(' 17 ')).toBe('17')
    expect(bilibiliPartitionId('知识 / 科学科普')).toBe('201')
    expect(bilibiliPartitionId('计算机技术')).toBe('231')
  })
  it('requires an explicit valid choice for an unknown name', () => {
    expect(bilibiliPartitionId('旧分区')).toBeUndefined()
    expect(bilibiliPartitionId('0')).toBeUndefined()
  })
})
