const platforms = {
  douyin: {
    host: 'creator.douyin.com',
    account: '/creator-micro/home',
    upload: '/creator-micro/content/upload',
    form: /^\/creator-micro\/content\/(?:upload|publish|post)(?:\/|$)/
  },
  weixin: {
    host: 'channels.weixin.qq.com',
    account: '/platform',
    upload: '/platform/post/create',
    form: /^\/platform\/post\/create(?:\/|$)/
  }
}
const forms = new Set(['snapshot', 'state', 'fill', 'click', 'fileStart', 'fileChunk', 'fileEnd'])
const jobs = new Map()
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const limitedMessage = '平台提示访问太频繁，已暂停本次操作。'
const blank = {
  controls: [],
  login: false,
  rateLimited: false,
  verification: false,
  previousDraft: false,
  uploadError: false,
  publishingError: false,
  uploading: false,
  accepted: false,
  url: ''
}
let link
let opening
let authorized = false
let heartbeat
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
async function proof(key, role, id, nonce, client) {
  const bytes = Uint8Array.from(key.match(/../g), (pair) => parseInt(pair, 16))
  const secret = await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return hex(
    await crypto.subtle.sign(
      'HMAC',
      secret,
      new TextEncoder().encode([role, id, nonce, client].join('|'))
    )
  )
}
async function stopJob(id) {
  const job = jobs.get(id)
  jobs.delete(id)
  if (!job) return
  if (job.doc)
    await chrome.tabs
      .sendMessage(job.tab, { op: 'detach', job: id }, { documentId: job.doc })
      .catch(() => {})
  if (job.purpose === 'check') await chrome.tabs.remove(job.tab).catch(() => {})
}
async function connect(code) {
  if (opening) return opening
  if (authorized) {
    if (code) throw new Error('请先在工具箱解除旧配对，并在扩展清除配对。')
    return
  }
  opening = (async () => {
    await storageReady
    const token = code || (await chrome.storage.local.get('pair')).pair
    const fields = /^EC1\.([a-f0-9]{24})\.([a-f0-9]{64})$/.exec(token || '')
    if (!fields) throw new Error('请粘贴工具箱生成的完整配对码。')
    const [, id, key] = fields
    const socket = new WebSocket('ws://127.0.0.1:43819/creator')
    const client = hex(crypto.getRandomValues(new Uint8Array(24)))
    link = socket
    let nonce
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => socket.close(), 6000)
      socket.onmessage = async ({ data }) => {
        try {
          const message = JSON.parse(data)
          if (socket !== link) return
          if (message.type === 'challenge' && !nonce && /^[0-9a-f]{64}$/.test(message.nonce)) {
            nonce = message.nonce
            socket.send(
              JSON.stringify({
                type: 'auth',
                id,
                client,
                enroll: !!code,
                proof: await proof(key, code ? 'enroll-extension' : 'extension', id, nonce, client)
              })
            )
          } else if (message.type === 'connected' && !authorized && nonce) {
            if (
              message.proof !==
              (await proof(key, code ? 'enroll-desktop' : 'desktop', id, nonce, client))
            )
              throw new Error()
            if (code) {
              const binding = await proof(key, 'binding', id, nonce, client)
              await chrome.storage.local.set({ pair: ['EC1', id, binding].join('.') })
            }
            authorized = true
            clearTimeout(timer)
            heartbeat = setInterval(() => {
              if (socket.readyState === WebSocket.OPEN) socket.send('{"type":"ping"}')
            }, 20_000)
            resolve()
          } else if (message.type === 'command' && authorized) {
            const reply = { type: 'reply', id: message.id }
            try {
              reply.value = await command(message.op, message.args)
            } catch (error) {
              reply.error = /[\u3400-\u9fff]/.test(error.message)
                ? error.message.slice(0, 200)
                : 'Chrome 标签页已关闭、页面已跳转或扩展无权访问。'
            }
            if (link === socket && socket.readyState === WebSocket.OPEN)
              socket.send(JSON.stringify(reply))
          }
        } catch {
          socket.close()
        }
      }
      socket.onerror = () => socket.close()
      socket.onclose = () => {
        clearTimeout(timer)
        if (link === socket) {
          authorized = false
          clearInterval(heartbeat)
          link = undefined
          for (const id of jobs.keys()) void stopJob(id)
        }
        reject(new Error('连接失败。请打开工具箱，首次连接请重新生成配对码。'))
      }
    })
  })()
  try {
    return await opening
  } finally {
    opening = undefined
  }
}

async function cooldown(platform) {
  const key = 'until-' + platform
  const until = (await chrome.storage.session.get(key))[key]
  if (until > Date.now())
    throw new Error(
      limitedMessage + '请在 ' + new Date(until).toLocaleTimeString() + ' 后手动重试。'
    )
}
async function pause(job, seconds = 60) {
  job.limited = true
  const key = 'until-' + job.platform
  const previous = (await chrome.storage.session.get(key))[key] || 0
  await chrome.storage.session.set({ [key]: Math.max(previous, Date.now() + seconds * 1000) })
}
// Observe only responses associated with the two creator sites in a toolbox-owned tab.
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.statusCode !== 429) return
    const job = [...jobs.values()].find(
      (item) =>
        item.tab === details.tabId &&
        new URL(details.url).hostname === platforms[item.platform].host
    )
    if (!job) return
    const retry = details.responseHeaders
      ?.find((header) => header.name.toLowerCase() === 'retry-after')
      ?.value?.trim()
    let seconds =
      retry && /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry || '') - Date.now()) / 1000
    if (!Number.isFinite(seconds) || seconds < 1) seconds = 60
    void pause(job, seconds)
  },
  {
    urls: ['https://creator.douyin.com/*', 'https://channels.weixin.qq.com/*'],
    types: ['main_frame', 'xmlhttprequest']
  },
  ['responseHeaders']
)

async function command(op, args) {
  if (op === 'account' || op === 'open') {
    if (!Object.hasOwn(platforms, args.platform)) throw new Error('未知创作平台。')
    const platform = platforms[args.platform]
    if (op === 'account') {
      await chrome.tabs.create({ url: 'https://' + platform.host + platform.account, active: true })
      return
    }
    await cooldown(args.platform)
    if (
      !['check', 'publish'].includes(args.purpose) ||
      typeof args.job !== 'string' ||
      jobs.has(args.job)
    )
      throw new Error('投稿任务无效。')
    const tab = await chrome.tabs.create({ url: 'about:blank', active: args.purpose === 'publish' })
    const job = { tab: tab.id, platform: args.platform, purpose: args.purpose }
    jobs.set(args.job, job)
    try {
      await chrome.tabs.update(tab.id, { url: 'https://' + platform.host + platform.upload })
    } catch (error) {
      await stopJob(args.job)
      throw error
    }
    return
  }
  if (op === 'close') return stopJob(args.job)
  const job = jobs.get(args.job)
  if (!job || !forms.has(op) || (job.purpose === 'check' && !['state', 'snapshot'].includes(op)))
    throw new Error('此标签页不属于当前投稿任务。')
  if (job.limited) throw new Error(limitedMessage + '请按平台提示稍后再试。')
  if (op !== 'snapshot') {
    if (!job.doc) throw new Error('投稿页已变化，请重新核对。')
    const response = await chrome.tabs.sendMessage(
      job.tab,
      { ...args, op },
      { documentId: job.doc }
    )
    if (!response || response.error) throw new Error(response?.error || '创作台控件未响应。')
    return response.value
  }
  const tab = await chrome.tabs.get(job.tab)
  const url = tab.url && URL.canParse(tab.url) ? new URL(tab.url) : undefined
  const platform = platforms[job.platform]
  if (tab.status === 'loading' || url?.href === 'about:blank')
    return { ...blank, accepted: !!job.accepted }
  if (url?.origin !== 'https://' + platform.host || !platform.form.test(url.pathname)) {
    // The browser owns sign-in and account pages. Only return a status, never read their contents.
    return { ...blank, login: !job.accepted, accepted: !!job.accepted }
  }
  if (job.doc) {
    try {
      const result = await chrome.tabs.sendMessage(
        job.tab,
        { op, job: args.job },
        { documentId: job.doc }
      )
      if (result?.value) {
        if (result.value.rateLimited) await pause(job)
        return { ...result.value, accepted: !!job.accepted || result.value.accepted }
      }
    } catch {
      /* The user or creator site navigated to another document. */
    }
  }
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: job.tab, frameIds: [0] },
    files: ['form.js'],
    world: 'ISOLATED'
  })
  if (!injection?.documentId || jobs.get(args.job) !== job) throw new Error('投稿页已关闭。')
  job.doc = injection.documentId
  const result = await chrome.tabs.sendMessage(
    job.tab,
    { op: 'attach', job: args.job, platform: job.platform, purpose: job.purpose },
    { documentId: job.doc }
  )
  if (!result?.value) throw new Error(result?.error || '无法读取创作台状态。')
  if (result.value.rateLimited) await pause(job)
  return result.value
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  if (sender.url !== chrome.runtime.getURL('popup.html')) {
    if (!sender.tab) return
    const job = jobs.get(message.job)
    if (
      message.op === 'accepted' &&
      sender.frameId === 0 &&
      job?.tab === sender.tab.id &&
      job.doc === sender.documentId &&
      job.purpose === 'publish'
    )
      job.accepted = true
    return
  }
  // Only the packaged extension popup can manage a pairing.
  ;(async () => {
    await storageReady
    if (message.op === 'pair') await connect(message.code)
    if (message.op === 'reconnect') await connect()
    if (message.op === 'forget') {
      if (jobs.size) throw new Error('请等待当前投稿任务结束。')
      await chrome.storage.local.remove('pair')
      link?.close()
      await delay(50)
    }
    return { paired: !!(await chrome.storage.local.get('pair')).pair, connected: authorized }
  })().then(reply, (error) => reply({ error: error.message }))
  return true
})
chrome.tabs.onRemoved.addListener((tab) => {
  for (const [id, job] of jobs) if (job.tab === tab) jobs.delete(id)
})
const reconnect = async () => {
  if (!authorized && !opening && (await chrome.storage.local.get('pair')).pair)
    await connect().catch(() => {})
}
chrome.runtime.onStartup.addListener(reconnect)
chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create('reconnect', { periodInMinutes: 1 })
  void reconnect()
})
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'reconnect') void reconnect()
})
void chrome.alarms.create('reconnect', { periodInMinutes: 1 })
void reconnect()
