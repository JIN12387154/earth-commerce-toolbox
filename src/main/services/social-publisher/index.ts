import { app, shell } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { bilibiliPartitionId } from '../../../shared/bilibili-partitions'
import type { DistributionPlatform, WebVideoCreatorStatus } from '../../../shared/distribution'
import type { CreatorBrand } from '../../../shared/creator-accounts'
import type { WebVideoMaterials, WebVideoPublishResult } from '../distribution/web-publish'
import { isBrandId } from '../creator-accounts/store'
import { protectWorkspace } from '../creator-accounts/cli-scope'
import { creatorPage } from '../creator-accounts/pages'
import { runWorker, type Operation, type SocialReply } from './worker'

const busy = new Set<string>()
let protectedRoot: Promise<string> | undefined
async function privateRoot(): Promise<string> {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA)
    throw new Error('本机视频投稿组件适用于 Windows x64。')
  const profile = createHash('sha256')
    .update(resolve(app.getPath('userData')).toLowerCase())
    .digest('hex')
    .slice(0, 20)
  const root = join(
    process.env.LOCALAPPDATA,
    'EarthCommerceToolboxPrivate',
    'social-auto-upload',
    profile
  )
  if (!protectedRoot)
    protectedRoot = mkdir(root, { recursive: true })
      .then(() => protectWorkspace(root))
      .then(() => root)
      .catch((e) => {
        protectedRoot = undefined
        throw e
      })
  return protectedRoot
}
function browserPath(): string {
  const roots = [
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
    process.env.LOCALAPPDATA
  ].filter((s): s is string => !!s)
  for (const [vendor, appName, exe] of [
    ['Google', 'Chrome', 'chrome.exe'],
    ['Microsoft', 'Edge', 'msedge.exe']
  ]) {
    for (const root of roots) {
      const path = join(root, vendor, appName, 'Application', exe)
      if (existsSync(path)) return path
    }
  }
  return ''
}
async function invoke(
  brand: string,
  platform: DistributionPlatform,
  operation: Operation,
  signal: AbortSignal,
  expected?: string,
  material?: WebVideoMaterials,
  progress?: (message: string) => void
): Promise<SocialReply> {
  if (!isBrandId(brand)) throw new Error('行业档案无效。')
  const profile = join(await privateRoot(), brand, platform)
  if (operation !== 'login' && !existsSync(join(profile, 'active.json')))
    return { state: 'failed', message: '请先点该平台的「登录 / 换号」。' }
  const key = brand + '/' + platform
  if (busy.has(key))
    return { state: 'failed', message: '该平台的登录或投稿窗口正在使用，请完成后再检查。' }
  busy.add(key)
  try {
    const root = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
    const python = join(root, 'social-runtime', 'python', 'python.exe')
    const script = join(root, 'social-publisher', 'runner.py')
    if (!existsSync(python) || !existsSync(script))
      throw new Error('缺少 social-auto-upload 运行组件，请重新安装 Windows 安装包。')
    const job = material?.job
    return await runWorker(
      python,
      script,
      {
        operation,
        platform,
        profile,
        browser: browserPath(),
        expected,
        ...(job && material
          ? {
              job: {
                video: material.mediaPaths[0],
                cover: material.coverPath,
                title: job.title,
                body: job.body,
                tid: bilibiliPartitionId(job.bilibiliCategory),
                copyright: job.bilibiliCopyright,
                source: job.bilibiliSource
              }
            }
          : {})
      },
      signal,
      progress
    )
  } finally {
    busy.delete(key)
  }
}
export async function socialAccount(
  brand: CreatorBrand,
  platform: DistributionPlatform,
  action: 'check' | 'login',
  signal: AbortSignal
): Promise<WebVideoCreatorStatus> {
  try {
    const result = await invoke(brand.id, platform, action, signal)
    if (result.state === 'ready' && result.uid)
      return {
        ready: true,
        verifiedAccountId: result.uid,
        message: result.name
          ? '已登录 · ' + result.name
          : '已登录 · ' + brand.name + '的本机专用会话'
      }
    return { ready: false, message: result.message }
  } catch (error) {
    return {
      ready: false,
      message: error instanceof Error ? error.message : '无法检查本机发布账号。'
    }
  }
}
export async function socialReview(
  brand: string,
  platform: DistributionPlatform,
  signal: AbortSignal
): Promise<void> {
  if (
    platform === 'bilibili' ||
    !existsSync(join(await privateRoot(), brand, platform, 'active.json'))
  )
    return shell.openExternal(creatorPage(platform, 'account'))
  const result = await invoke(brand, platform, 'review', signal)
  if (result.state !== 'ready') throw new Error(result.message)
}
export async function socialPublish(
  brand: CreatorBrand,
  expected: string,
  material: WebVideoMaterials,
  signal: AbortSignal,
  progress: (message: string) => void
): Promise<WebVideoPublishResult> {
  if (!expected) return { state: 'failed', message: '请先检查本次投稿账号。' }
  try {
    const result = await invoke(
      brand.id,
      material.job.platform,
      'publish',
      signal,
      expected,
      material,
      progress
    )
    if (result.state === 'submitted')
      return { state: 'submitted', message: result.message, url: result.url, workId: result.workId }
    return { state: result.state === 'failed' ? 'failed' : 'unknown', message: result.message }
  } catch (error) {
    return {
      state: 'failed',
      message: error instanceof Error ? error.message : '本机投稿组件启动失败。'
    }
  }
}
