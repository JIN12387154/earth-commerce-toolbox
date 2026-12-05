import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const polydlEntries = [
  { file: 'index.js', client: 'got' },
  { file: 'index.cjs', client: 'got__default.default' }
]

export function patchPolydlVideoTimeout(source, client) {
  const stream = `const downloadStream = ${client}.stream(url, {\n        `
  const before = stream + 'timeout: { request: this.config.timeout },'
  // got's request timer covers the whole response. A socket timer allows a slow
  // video to finish while still stopping a connection that stops delivering data.
  const after = stream + `timeout: extension === ".mp4"
          ? {
              lookup: this.config.timeout,
              connect: this.config.timeout,
              secureConnect: this.config.timeout,
              response: this.config.timeout,
              socket: this.config.timeout
            }
          : { request: this.config.timeout },`

  if (source.includes(after)) return source
  const offset = source.indexOf(before)
  if (offset < 0 || source.indexOf(before, offset + before.length) >= 0) {
    throw new Error('Polydl video stream has changed. Review the download timeout patch.')
  }
  return source.replace(before, after)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const require = createRequire(import.meta.url)
  const dist = dirname(require.resolve('polydl'))
  const { version } = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8'))
  if (version !== '0.6.0') {
    throw new Error(`Unsupported polydl version for the download timeout patch: ${version}`)
  }
  for (const { file, client } of polydlEntries) {
    const path = join(dist, file)
    const source = readFileSync(path, 'utf8')
    const patched = patchPolydlVideoTimeout(source, client)
    if (patched !== source) writeFileSync(path, patched, 'utf8')
  }
}
