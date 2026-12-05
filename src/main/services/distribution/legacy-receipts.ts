import { app, safeStorage } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AiFlowRef } from '../../../shared/aitoearn'
import type { DistributionPlatform } from '../../../shared/distribution'
import type { WebVideoPublishResult } from './web-publish'

/** Read-only recovery of already submitted 1.10.0 tasks. */
export async function pollCloudReceipt(
  brand: string,
  platform: DistributionPlatform,
  ref: AiFlowRef
): Promise<WebVideoPublishResult | undefined> {
  if (platform !== 'kuaishou' && platform !== 'bilibili')
    throw new Error('此任务没有旧版开放平台回执。')
  const saved = await readFile(join(app.getPath('userData'), 'aitoearn-connections.bin'))
  const key = JSON.parse(safeStorage.decryptString(saved))[brand]?.key
  if (typeof key !== 'string' || !key)
    throw new Error('旧任务所用的密钥不在本机，请到对应创作台核对。')
  const response = await fetch(
    'https://aitoearn.cn/api/v2/channels/publish/flows/' + encodeURIComponent(ref.flowId),
    {
      headers: { 'X-Api-Key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(30000)
    }
  )
  if (!response.ok) throw new Error('旧版任务回执查询失败（' + response.status + '）。')
  const payload = await response.json()
  if (
    payload?.code !== 0 ||
    payload.data?.flowId !== ref.flowId ||
    !Array.isArray(payload.data.tasks)
  )
    throw new Error('旧任务回执暂不可用。')
  const expected = platform === 'kuaishou' ? 'KWAI' : 'bilibili'
  const tasks = payload.data.tasks as {
    id?: string
    platform?: string
    accountId?: string
    status?: number
    platformWorkId?: string
    workLink?: string
    failReason?: string
    errorMsg?: string
  }[]
  const task = tasks.find(
    (t) =>
      t.platform === expected &&
      t.accountId === ref.accountId &&
      (!ref.taskId || t.id === ref.taskId)
  )
  if (task?.status === 1)
    return {
      state: 'submitted',
      message: '旧版开放平台确认投稿成功。',
      workId: task.platformWorkId,
      url: task.workLink
    }
  if (task?.status === -1 || task?.status === 9)
    return { state: 'failed', message: task.failReason || task.errorMsg || '原任务已失败或取消。' }
  return undefined
}
