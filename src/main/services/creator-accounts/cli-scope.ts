import { app, safeStorage } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { OWNER_CREATOR_ID } from '../../../shared/creator-accounts'
import {
  date,
  isVerifiedScopedCliVersion,
  makeOfficialCommand,
  officialCliPath,
  OfficialCliError,
  text,
  verifiedScopedCliVersions,
  type OfficialCommand
} from '../douyin-studio/official-cli'
import { qrImage } from '../douyin-studio/read'
import { DouyinCliVault, scopedQrPath } from './cli-vault'

const execute = promisify(execFile)
const operations = new Set<Promise<unknown>>()
const duringShutdown = new AbortController()
export const creatorOperationsSignal = duringShutdown.signal
let vault: DouyinCliVault | undefined
let supportedBinary: string | undefined

export async function protectWorkspace(path: string): Promise<void> {
  const systemRoot = process.env.SystemRoot
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error('无法定位 Windows 安全工具。')
  const system = join(systemRoot, 'System32')
  const options = { windowsHide: true, timeout: 5000, maxBuffer: 4096, encoding: 'utf8' as const }
  try {
    const { stdout } = await execute(
      join(system, 'whoami.exe'),
      ['/user', '/fo', 'csv', '/nh'],
      options
    )
    const sid = /"(S-1-[0-9-]+)"\s*$/i.exec(stdout)?.[1]
    if (!sid) throw new Error()
    await execute(
      join(system, 'icacls.exe'),
      [path, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)(F)`],
      options
    )
  } catch {
    throw new Error('无法设置当前 Windows 用户专用的授权目录。')
  }
}

function getVault(): DouyinCliVault {
  if (vault) return vault
  const userData = app.getPath('userData')
  const localAppData = process.env.LOCALAPPDATA
  if (
    process.platform !== 'win32' ||
    !localAppData ||
    !isAbsolute(localAppData) ||
    localAppData.startsWith('\\\\')
  )
    throw new Error('无法定位当前 Windows 用户的抖音授权目录。')
  const installProfile = createHash('sha256')
    .update(userData.toLowerCase())
    .digest('hex')
    .slice(0, 20)
  vault = new DouyinCliVault(
    join(localAppData, 'EarthCommerceToolboxPrivate', 'douyin-cli-' + installProfile),
    join(userData, 'creator-accounts', 'douyin-cli'),
    {
      encrypt: (plaintext) => safeStorage.encryptString(plaintext),
      decrypt: (ciphertext) => safeStorage.decryptString(ciphertext)
    },
    protectWorkspace
  )
  return vault
}

export function initializeCreatorCli(): void {
  // Keep any cleanup failure attached to the vault so subsequent calls fail closed.
  if (process.platform === 'win32') {
    void Promise.resolve()
      .then(() => getVault().initialize())
      .catch(() => undefined)
  }
}

export function hasRunningCreatorOperations(): boolean {
  return operations.size > 0
}

export async function shutdownCreatorOperations(): Promise<void> {
  duringShutdown.abort()
  await Promise.allSettled([...operations])
  await vault?.cleanup()
}

export function trackCreatorOperation<T>(operation: () => Promise<T>): Promise<T> {
  if (duringShutdown.signal.aborted) return Promise.reject(new Error('工具箱正在退出。'))
  const result = operation()
  operations.add(result)
  const finished = (): void => {
    operations.delete(result)
  }
  void result.then(finished, finished)
  return result
}

async function requireScopedCli(): Promise<void> {
  const binary = officialCliPath()
  if (!binary) throw new OfficialCliError('本机没有安装抖音官方 CLI。', true)
  try {
    const stat = statSync(binary)
    const fingerprint = `${binary}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
    if (supportedBinary === fingerprint) return
    const { stdout } = await execute(binary, ['--version'], {
      signal: duringShutdown.signal,
      windowsHide: true,
      timeout: 20000,
      maxBuffer: 4096,
      encoding: 'utf8'
    })
    if (!isVerifiedScopedCliVersion(stdout))
      throw new OfficialCliError(
        `当前抖音官方 CLI 版本尚未核验独立行业授权，请使用已验证的 ${verifiedScopedCliVersions.join(' 或 ')}。`,
        true
      )
    supportedBinary = fingerprint
  } catch (error) {
    if (error instanceof OfficialCliError) throw error
    throw new OfficialCliError('暂时无法取得本机抖音 CLI 版本，请稍后重试。', true)
  }
}

export function creatorDouyinCommand(brandId: string): OfficialCommand {
  if (brandId === OWNER_CREATOR_ID) {
    return (args, options) => {
      const env = { ...process.env }
      for (const key of Object.keys(env)) {
        if (/^DOUYIN_OPEN_CLI_(AUTH|CONFIG)_DIR$/i.test(key)) delete env[key]
      }
      return makeOfficialCommand(env, duringShutdown.signal)(args, options)
    }
  }
  return async (args, options) => {
    if (duringShutdown.signal.aborted) throw new OfficialCliError('工具箱正在退出。', true)
    await requireScopedCli()
    if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable())
      throw new OfficialCliError('本机 Windows 授权加密不可用，暂时无法使用独立抖音授权。', true)
    const login = args[0] === 'auth' && args[1] === 'login'
    return getVault().withProfile(
      brandId,
      async (workspace) => {
        const env = { ...process.env }
        for (const key of Object.keys(env)) {
          if (/^(TEMP|TMP|DOUYIN_OPEN_CLI_(AUTH_DIR|CONFIG_DIR|TELEMETRY))$/i.test(key))
            delete env[key]
        }
        const temp = join(workspace, 'temp')
        const run = makeOfficialCommand(
          {
            ...env,
            DOUYIN_OPEN_CLI_AUTH_DIR: join(workspace, 'auth'),
            DOUYIN_OPEN_CLI_CONFIG_DIR: join(workspace, 'config'),
            DOUYIN_OPEN_CLI_TELEMETRY: '0',
            TEMP: temp,
            TMP: temp
          },
          duringShutdown.signal,
          temp
        )
        const payload = await run(args, options)
        if (login) {
          payload.qr_image_data = await qrImage(
            await scopedQrPath(workspace, text(payload.qr_image_path))
          )
          delete payload.qr_image_path
        }
        return payload
      },
      login
        ? {
            resume: args.includes('--complete'),
            pending: (result) => {
              if (result.status === 'success') return null
              if (result.status !== 'pending') throw new Error('抖音官方 CLI 未返回登录状态。')
              const expires = date(result.expires_at)
              return { expires: expires ? Date.parse(expires) : null }
            }
          }
        : undefined
    )
  }
}
