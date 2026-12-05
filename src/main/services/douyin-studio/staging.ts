import { app } from 'electron'
import { lstat, mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { OfficialCliError } from './official-cli'
import { videoExtensions } from './publish'

let stagingReady: Promise<string> | undefined

export function douyinStagingDirectory(): Promise<string> {
  return (stagingReady ??= initialize(join(app.getPath('userData'), 'douyin-studio', 'staging')))
}

async function initialize(root: string): Promise<string> {
  try {
    await mkdir(root, { recursive: true })
    if (!(await lstat(root)).isDirectory()) throw new Error()
    const entries = await readdir(root, { withFileTypes: true })
    const stagedNames = new Set(videoExtensions.map((ext) => 'clip.' + ext))
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^earth-douyin-[A-Za-z0-9]{6}$/.test(entry.name)) continue
      const folder = join(root, entry.name)
      const files = await readdir(folder, { withFileTypes: true })
      if (files.length === 0) await rmdir(folder)
      else if (files.length === 1 && files[0].isFile() && stagedNames.has(files[0].name)) {
        await rm(join(folder, files[0].name), { force: true })
        await rmdir(folder)
      }
    }
    return root
  } catch {
    throw new OfficialCliError('抖音投稿暂存目录无法核对，请检查本机存储后重试。', true)
  }
}
