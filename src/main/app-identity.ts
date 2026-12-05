import { app } from 'electron'
import { existsSync, readFileSync, statSync } from 'fs'
import { isAbsolute, join } from 'path'

app.setName('地球带货工具箱')

export let ownerProfileIssue: string | null = null

function dataDirectory(): string {
  if (process.env.EARTH_TOOLBOX_TEST_DATA_DIR) return process.env.EARTH_TOOLBOX_TEST_DATA_DIR

  // Installed owner copies can point to one profile shared by desktop and scheduled launches.
  const descriptor = join(app.getPath('home'), '.earth-commerce-toolbox-profile.json')
  if (app.isPackaged && existsSync(descriptor)) {
    try {
      const { directory } = JSON.parse(readFileSync(descriptor, 'utf8').replace(/^\uFEFF/, ''))
      if (
        typeof directory === 'string' &&
        isAbsolute(directory) &&
        statSync(join(directory, 'data.db')).isFile()
      ) {
        return directory
      }
    } catch {
      // bootstrap reports the unavailable profile before opening or creating a database.
    }
    ownerProfileIssue = '无法读取本机工作箱的数据目录，请恢复原数据目录后再启动。'
  }
  const current = join(app.getPath('home'), 'EarthCommerceToolboxData')
  const legacy = join(app.getPath('appData'), 'dym')
  if (!existsSync(join(current, 'data.db')) && existsSync(join(legacy, 'data.db'))) return legacy
  return current
}

app.setPath('userData', dataDirectory())
