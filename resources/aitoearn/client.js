'use strict'
const statusLine = document.querySelector('#status')
const activity = document.querySelector('#activity')
document.querySelector('#origin').textContent = location.origin + '/'
const fromToolbox = location.hash.slice(1)
if (/^[0-9a-f]{64}$/.test(fromToolbox)) {
  sessionStorage.setItem('earth-aitoearn-session', fromToolbox)
  history.replaceState(null, '', location.pathname)
}
const token = sessionStorage.getItem('earth-aitoearn-session')
const jobs = new Map()
let socket
let authenticated = false
let retry
function send(data) {
  if (!authenticated || socket.readyState !== WebSocket.OPEN) throw new Error('工具箱连接已断开。')
  socket.send(JSON.stringify(data))
}
async function checkPermission() {
  const plugin = window.AIToEarnPlugin
  if (!plugin || typeof plugin.publish !== 'function')
    throw new Error('请安装 AiToEarn 扩展，将本页网址加入允许列表，然后刷新。')
  const permission = await plugin.checkPermission()
  if (!permission?.granted) throw new Error('请在 AiToEarn 扩展中授权本页，然后刷新。')
  return plugin
}
async function status() {
  if (!authenticated) return
  let available = false
  let message
  try {
    await checkPermission()
    available = true
    message = 'AiToEarn 已连接。保持本页打开，回工具箱检查平台登录。'
  } catch (e) {
    message = e.message
  }
  statusLine.textContent = message
  if (authenticated) send({ type: 'status', available, message })
}
async function account(plugin, platform) {
  // Only these public account fields leave this call. Do not serialize the SDK account object.
  const { uid, nickname, type, xhsLoginStatus, wxSphLoginStatus } = await plugin.login(platform)
  if (
    type !== platform ||
    !uid ||
    (platform === 'xhs' && xhsLoginStatus && (!xhsLoginStatus.home || !xhsLoginStatus.creator)) ||
    (platform === 'wxSph' && wxSphLoginStatus?.channels === false)
  )
    throw new Error('请在此 Chrome 配置文件登录对应平台；小红书需要登录主页和创作中心。')
  return { uid: String(uid), name: String(nickname || uid) }
}
async function removeStaleFiles() {
  if (!navigator.storage?.getDirectory) return
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('earth-aitoearn-media', { create: true })
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== 'file' || !/^[a-f0-9-]{36}-(video|cover)$/.test(name)) continue
    const file = await handle.getFile()
    if (file.lastModified < Date.now() - 24 * 60 * 60_000) await dir.removeEntry(name)
  }
}
async function material(id, field, name, signal, clean) {
  const response = await fetch('/material/' + id + '/' + field, {
    headers: { Authorization: 'Bearer ' + token },
    signal,
    cache: 'no-store'
  })
  if (!response.ok || !response.body) throw new Error('工具箱未能读取本次所选素材。')
  const mime = response.headers.get('Content-Type') || 'application/octet-stream'
  const size = Number(response.headers.get('Content-Length'))
  let blob
  if (size > 32 * 1024 ** 2 && navigator.storage?.getDirectory) {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('earth-aitoearn-media', { create: true })
    const key = id + '-' + field
    const handle = await dir.getFileHandle(key, { create: true })
    clean.push(() => dir.removeEntry(key))
    await response.body.pipeTo(await handle.createWritable(), { signal })
    blob = await handle.getFile()
  } else blob = await response.blob()
  if (!blob.size || blob.size !== size) throw new Error('读取的视频或封面不完整。')
  return new File([blob], name, { type: mime })
}
async function run(task) {
  const { id, platform } = task
  if (jobs.has(id) || !['douyin', 'xhs', 'wxSph'].includes(platform)) return
  const abort = new AbortController()
  const state = { abort, proceed: null }
  jobs.set(id, state)
  const clean = []
  let started = false
  const finish = (data) => {
    if (authenticated && !abort.signal.aborted) send({ type: 'result', id, ...data })
  }
  try {
    const plugin = await checkPermission()
    const current = await account(plugin, platform)
    if (task.type === 'check') {
      finish({ state: 'ready', ...current })
      return
    }
    if (task.type !== 'publish' || current.uid !== task.expectedUid)
      throw new Error('Chrome 中的账号已改变，请回工具箱重新检查平台登录。')
    send({ type: 'progress', id, message: '正在把选定的视频交给 AiToEarn。' })
    const video = await material(id, 'video', task.videoName, abort.signal, clean)
    const cover = task.coverName
      ? await material(id, 'cover', task.coverName, abort.signal, clean)
      : undefined
    if ((await account(plugin, platform)).uid !== task.expectedUid)
      throw new Error('账号已切换，请重新核对。')
    abort.signal.throwIfAborted()
    await new Promise((resolve, reject) => {
      state.proceed = resolve
      abort.signal.addEventListener('abort', () => reject(new Error('操作已停止。')), {
        once: true
      })
      send({ type: 'begin', id })
    })
    abort.signal.throwIfAborted()
    started = true
    let lastProgress = ''
    const result = await plugin.publish(
      {
        platform,
        type: 'video',
        title: task.title,
        desc: task.desc,
        video,
        ...(cover ? { cover } : {})
      },
      (event) => {
        if (!authenticated || abort.signal.aborted) return
        const stage = {
          download: '读取素材',
          upload: '上传素材',
          publish: '提交投稿',
          complete: '等待作品回执',
          error: '平台报告异常'
        }[event.stage]
        if (!stage) return
        const progress = Number.isFinite(event.progress)
          ? ' ' + Math.max(0, Math.min(100, Math.floor(event.progress / 5) * 5)) + '%'
          : ''
        const message = 'AiToEarn · ' + stage + progress
        if (message !== lastProgress) {
          lastProgress = message
          activity.textContent = message
          send({ type: 'progress', id, message })
        }
      }
    )
    if (result?.success === false)
      finish({
        state: 'failed',
        message:
          [result.failReason, result.errorCode].filter(Boolean).join(' · ') ||
          'AiToEarn 返回发布失败。'
      })
    else if (result?.success === true && (result.workId || result.shareLink))
      finish({
        state: 'submitted',
        workId: result.workId && String(result.workId),
        url: result.shareLink
      })
    else
      finish({ state: 'unknown', message: 'AiToEarn 尚未返回可核对的作品号或链接，请在平台确认。' })
  } catch (error) {
    finish({
      state: started ? 'unknown' : 'failed',
      message: String(error?.message || 'AiToEarn 请求失败。').slice(0, 300)
    })
  } finally {
    jobs.delete(id)
    await Promise.allSettled(clean.map((f) => f()))
  }
}
function connect() {
  if (!token) {
    statusLine.textContent = '请从工具箱的「AiToEarn 发布设置」打开本页。'
    return
  }
  socket = new WebSocket('ws://' + location.host + '/connection')
  socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', token }))
  socket.onmessage = ({ data }) => {
    const task = JSON.parse(data)
    if (task.type === 'welcome') {
      authenticated = true
      void status()
      void removeStaleFiles().catch(() => {})
      return
    }
    if (task.type === 'proceed') {
      jobs.get(task.id)?.proceed?.()
      return
    }
    if (task.type === 'cancel') {
      jobs.get(task.id)?.abort.abort()
      return
    }
    if (authenticated) void run(task)
  }
  socket.onclose = () => {
    const wasConnected = authenticated
    authenticated = false
    for (const state of jobs.values()) state.abort.abort()
    statusLine.textContent = '连接已断开。请从工具箱重新打开连接页。'
    if (wasConnected) retry = setTimeout(connect, 1500)
  }
}
document.querySelector('#refresh').onclick = () => {
  if (authenticated) void status()
  else if (!socket || socket.readyState === WebSocket.CLOSED) {
    clearTimeout(retry)
    connect()
  }
}
connect()
