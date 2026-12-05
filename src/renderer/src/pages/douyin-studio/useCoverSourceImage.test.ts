import { expect, it } from 'vitest'
import { createLatestFrameQueue } from './useCoverSourceImage'

it('只解码正在读取的帧和最后一次等待的帧', async () => {
  const enqueue = createLatestFrameQueue()
  const frames: number[] = []
  let complete!: () => void
  const inFlight = enqueue(async () => {
    frames.push(100)
    await new Promise<void>((resolve) => {
      complete = resolve
    })
  })
  await enqueue(async () => {
    frames.push(200)
  })
  await enqueue(async () => {
    frames.push(300)
  })
  expect(frames).toEqual([100])
  complete()
  await inFlight
  expect(frames).toEqual([100, 300])
})

it('优先处理时间轴请求，再继续读取缩略图', async () => {
  const enqueue = createLatestFrameQueue()
  const frames: string[] = []
  let complete!: () => void
  const inFlight = enqueue(async () => {
    frames.push('正在读取')
    await new Promise<void>((resolve) => {
      complete = resolve
    })
  }, true)
  await enqueue(async () => {
    frames.push('抽样')
  }, true)
  await enqueue(async () => {
    frames.push('当前时间')
  })
  complete()
  await inFlight
  expect(frames).toEqual(['正在读取', '当前时间', '抽样'])
})
