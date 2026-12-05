import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runWorker, type Operation } from './worker'

const bundled = resolve('resources/social-runtime/python/python.exe')
const python = existsSync(bundled) ? bundled : process.platform === 'win32' ? 'python' : 'python3'
const canRun = spawnSync(python, ['--version'], { windowsHide: true }).status === 0

describe.skipIf(!canRun)('local social-auto-upload child process', () => {
  let directory: string
  let script: string
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'toolbox-social-protocol-'))
    script = join(directory, 'fixture.py')
    writeFileSync(
      script,
      [
        'import sys, json',
        'case = json.loads(sys.stdin.readline())["expected"]',
        'def send(**message): print(json.dumps(message), flush=True)',
        'if case in ("success", "lost", "cancel"): send(type="begin")',
        'if case in ("success", "no-begin"): send(type="result",state="submitted",workId="test-id")',
        'if case == "check": send(type="result",state="ready",uid="profile-id",name="fixture")',
        'if case == "cancel": sys.stdin.read()'
      ].join('\n')
    )
  })
  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  function run(
    expected: string,
    operation: Operation = 'publish',
    controller = new AbortController(),
    progress?: (message: string) => void
  ) {
    return runWorker(
      python,
      script,
      { operation, expected, platform: 'douyin', profile: directory, browser: '' },
      controller.signal,
      progress
    )
  }

  it('requires the final submission marker before accepting an acknowledgement', async () => {
    expect(await run('no-begin')).toMatchObject({ state: 'unknown' })
    expect(await run('success')).toMatchObject({ state: 'submitted', workId: 'test-id' })
  })
  it('distinguishes disconnection before and after the final action', async () => {
    expect(await run('lost')).toMatchObject({ state: 'unknown' })
    expect(await run('fail')).toMatchObject({ state: 'failed' })
  })
  it('preserves uncertainty on shutdown after submitting', async () => {
    const controller = new AbortController()
    expect(await run('cancel', 'publish', controller, () => controller.abort())).toMatchObject({
      state: 'unknown'
    })
  })
  it('round-trips a verified local account', async () => {
    expect(await run('check', 'check')).toMatchObject({
      state: 'ready',
      uid: 'profile-id',
      name: 'fixture'
    })
  })
})
