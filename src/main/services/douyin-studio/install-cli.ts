import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { link, lstat, mkdir, mkdtemp, open, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { officialCliPath } from './official-cli'

const versionUrl = 'https://open.douyin.com/api/douyin/v1/cli/version/'
const releaseUrl = 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli'
const executableName = 'douyin-open-cli.exe'
const metadataLimit = 128 * 1024
const fileLimit = 128 * 1024 * 1024
const execute = promisify(execFile)
type Fetch = (url: string, init: RequestInit) => Promise<Response>

async function* download(
  fetcher: Fetch,
  url: string,
  limit: number,
  timeout: number
): AsyncGenerator<Buffer> {
  const abort = AbortSignal.timeout(timeout)
  const response = await fetcher(url, { redirect: 'error', credentials: 'omit', signal: abort })
  const reader = response.body?.getReader()
  if (!reader) throw new Error('抖音下载服务器没有返回文件。')
  try {
    if (!response.ok) throw new Error('抖音下载服务器暂时不可用。')
    let length = 0
    if (Number(response.headers.get('content-length')) > limit)
      throw new Error('抖音下载文件超出大小限制。')
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.length
      if (length > limit) throw new Error('抖音下载文件超出大小限制。')
      yield Buffer.from(value)
    }
    if (!length) throw new Error('抖音下载文件为空。')
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

async function metadata(fetcher: Fetch, url: string): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of download(fetcher, url, metadataLimit, 20_000)) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function extractExecutable(tarPath: string, archive: string, output: string): Promise<void> {
  const options = { windowsHide: true, timeout: 20_000, maxBuffer: metadataLimit, encoding: 'utf8' as const }
  const { stdout } = await execute(tarPath, ['-tf', archive], options)
  const matching = stdout.split(/\r?\n/).filter((name) => {
    const normalized = name.replaceAll('\\', '/').replace(/\/+$/, '')
    return basename(normalized).toLowerCase() === executableName
  })
  if (matching.length !== 1 || ![executableName, './' + executableName].includes(matching[0]))
    throw new Error('抖音安装包中缺少唯一的根目录程序文件。')
  const entry = matching[0]
  const { stdout: details } = await execute(tarPath, ['-tvf', archive, '--', entry], options)
  const match = /^-\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+[^\r\n]+\r?\n?$/.exec(details)
  const bytes = Number(match?.[1])
  if (!Number.isSafeInteger(bytes) || bytes < 64 || bytes > fileLimit)
    throw new Error('抖音安装包中的程序类型或大小异常。')

  const child = spawn(tarPath, ['-xOf', archive, '--', entry], {
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    signal: AbortSignal.timeout(30_000)
  })
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error('解压抖音 CLI 失败。')))
  })
  let written = 0
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      written += chunk.length
      if (written > bytes) callback(new Error('抖音程序解压大小超出安装包记录。'))
      else callback(null, chunk)
    }
  })
  try {
    await Promise.all([exited, pipeline(child.stdout, limit, createWriteStream(output, { flags: 'wx' }))])
  } catch (error) {
    child.kill()
    await exited.catch(() => undefined)
    throw error
  }
  const file = await open(output, 'r')
  try {
    const magic = Buffer.alloc(2)
    await file.read(magic)
    if (written !== bytes || magic.toString() !== 'MZ')
      throw new Error('解压得到的抖音 CLI 文件不完整。')
  } finally {
    await file.close()
  }
}

export async function installWindowsCliPackage(
  destination: string,
  tarPath: string,
  fetcher: Fetch
): Promise<void> {
  const bin = dirname(destination)
  const root = dirname(bin)
  try {
    if (!(await lstat(destination)).isFile()) throw new Error('现有抖音 CLI 路径无效。')
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const versionResponse = JSON.parse(await metadata(fetcher, versionUrl)) as {
    data?: { latest_version?: unknown }
  }
  const version = typeof versionResponse.data?.latest_version === 'string'
    ? versionResponse.data.latest_version.trim()
    : ''
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version) || version.length > 80)
    throw new Error('抖音官方版本信息无效。')
  const name = 'douyin-open-cli-' + version + '-windows-amd64.zip'
  const checksums = await metadata(fetcher, releaseUrl + '/SHA256SUMS-' + encodeURIComponent(version))
  const lines = checksums.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.endsWith('  ' + name))
  const expected = lines.length === 1 ? /^([0-9a-fA-F]{64})  /.exec(lines[0])?.[1] : undefined
  if (!expected) throw new Error('抖音安装包缺少唯一的 SHA-256 校验值。')

  for (const path of [root, bin]) {
    await mkdir(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    if (!(await lstat(path)).isDirectory()) throw new Error('抖音 CLI 安装目录无效。')
  }
  const temporary = await mkdtemp(join(bin, '.earth-cli-'))
  const archive = join(temporary, 'download.zip')
  const output = join(temporary, executableName)
  const hash = createHash('sha256')
  const source = async function* (): AsyncGenerator<Buffer> {
    for await (const chunk of download(fetcher, releaseUrl + '/' + encodeURIComponent(name), fileLimit, 120_000)) {
      hash.update(chunk)
      yield chunk
    }
  }
  try {
    await pipeline(source(), createWriteStream(archive, { flags: 'wx' }))
    if (hash.digest('hex') !== expected.toLowerCase())
      throw new Error('抖音安装包的 SHA-256 校验失败。')
    await extractExecutable(tarPath, archive, output)
    // Both paths are on the same volume. Linking publishes the complete file without replacing an existing one.
    await link(output, destination).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST' || !(await lstat(destination)).isFile()) throw error
    })
  } finally {
    await Promise.allSettled([unlink(archive), unlink(output)])
    await rmdir(temporary).catch(() => undefined)
  }
}

let pending: Promise<void> | undefined

export function installOfficialCli(fetcher: Fetch): Promise<void> {
  const destination = officialCliPath()
  const system = process.env.SystemRoot
  if (!destination || process.arch !== 'x64' || !system || !isAbsolute(system))
    return Promise.reject(new Error('此安装入口支持 Windows x64，请查看官方安装指南。'))
  if (!pending) {
    pending = installWindowsCliPackage(destination, join(system, 'System32', 'tar.exe'), fetcher)
      .catch(() => { throw new Error('未能安装抖音官方 CLI。请重试，或使用官方安装指南。') })
      .finally(() => { pending = undefined })
  }
  return pending
}
