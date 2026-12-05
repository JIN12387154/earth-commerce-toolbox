import { app, shell } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ffprobePath } from '../../utils/ffmpeg-path'
import { readCoverVideoMetadata } from '../distribution/cover-video'
import {
  aiExtensionStore,
  aiKeysUrl,
  isCloudPlatform,
  type AiSetup,
  type CloudPlatform,
  type AiFlowRef
} from '../../../shared/aitoearn'
import type { DistributionPlatform } from '../../../shared/distribution'
import { creatorPage } from '../creator-accounts/pages'
import { AiBrowser } from './browser'
import { AiCloud } from './cloud'
import { bindAccount, connectionSettings } from './vault'

let browser: AiBrowser | undefined
export function aiBrowser(): AiBrowser {
  if (!browser) {
    browser = new AiBrowser(
      join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'aitoearn')
    )
    app.once('will-quit', () => browser?.close())
  }
  return browser
}
export function aiSetup(brand: string): AiSetup {
  const { key, accounts } = connectionSettings(brand)
  return { hasKey: !!key, accounts, connected: aiBrowser().connected(brand) }
}
export function cloudFor(brand: string) {
  const settings = connectionSettings(brand)
  return {
    ...settings,
    cloud: new AiCloud(
      settings.key,
      fetch,
      async (path) => (await readCoverVideoMetadata(ffprobePath, path)).durationMs / 1000
    )
  }
}
export function cloudAccount(brand: string, platform: CloudPlatform) {
  const { cloud, accounts, key } = cloudFor(brand)
  if (!key) throw new Error('请在「AiToEarn 发布设置」填写国内站 API Key。')
  const account = accounts[platform]
  if (!account) throw new Error('请在「AiToEarn 发布设置」选择此平台的授权账号。')
  return { cloud, account }
}
export async function selectAccount(
  brand: string,
  platform: CloudPlatform,
  id: string
): Promise<void> {
  const { cloud, key } = cloudFor(brand)
  const selected = id
    ? (await cloud.accounts(AbortSignal.timeout(30_000))).find(
        (a) => a.id === id && a.platform === platform
      )
    : undefined
  if (id && !selected) throw new Error('所选账号不可用。')
  bindAccount(brand, key, platform, selected)
}
async function openChrome(url: string): Promise<void> {
  const paths =
    process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
          .filter((p): p is string => !!p)
          .map((p) => join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium']
  const exe = paths.find((p) => existsSync(p))
  if (!exe) return shell.openExternal(url)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(exe, ['--new-tab', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
export async function openAi(brand: string, destination: string): Promise<void> {
  if (destination === 'connect') return openChrome(await aiBrowser().connectionUrl(brand))
  if (destination === 'extension') return openChrome(aiExtensionStore)
  if (destination === 'keys') return shell.openExternal(aiKeysUrl)
  if (destination === 'center') return shell.openExternal('https://aitoearn.cn/zh-CN')
  throw new Error('未知的 AiToEarn 页面。')
}
export async function openAiAccount(brand: string, platform: DistributionPlatform): Promise<void> {
  if (!isCloudPlatform(platform)) return openChrome(creatorPage(platform, 'account'))
  const url = await cloudFor(brand).cloud.authorize(platform, AbortSignal.timeout(30_000))
  return shell.openExternal(url)
}
export async function pollCloudReceipt(brand: string, platform: CloudPlatform, ref: AiFlowRef) {
  return cloudFor(brand).cloud.receipt(platform, ref, AbortSignal.timeout(30_000))
}
