// Runs in Chrome's isolated world, only after the extension opens a specific upload tab.
;(() => {
  if (globalThis.earthCreatorListener) return
  globalThis.earthCreatorListener = true
  const allowed = () =>
    location.protocol === 'https:' &&
    !location.port &&
    ((location.hostname === 'creator.douyin.com' &&
      /^\/creator-micro\/content\/(?:upload|publish|post)(?:\/|$)/.test(location.pathname)) ||
      (location.hostname === 'channels.weixin.qq.com' &&
        /^\/platform\/post\/create(?:\/|$)/.test(location.pathname)))
  const controls = new Map()
  const ids = new WeakMap()
  let sequence = crypto.getRandomValues(new Uint32Array(1))[0] * 4096
  let task,
    file,
    observer,
    sentReceipt = false
  const modalSelector =
    '[role="dialog"],[aria-modal="true"],[class*="-modal"],[class*="modal-"],[class*="dialog"]'
  const alertSelector =
    '[role="alert"],[role="status"],[aria-live],[class*="toast"],[class*="message-content"],[class*="success-tip"],[class*="notification"]'
  const controlSelector =
    'button,input,textarea,[contenteditable],[role="button"],[role="tab"],[class*="btn"],[class*="button"],[class*="upload"],[class*="cover"]'
  const success =
    /^(?:视频|作品|稿件)?(?:发布成功|发表成功|投稿成功|已提交审核|稿件投递成功|提交成功)(?:[！!。\s]|$)/
  const visible = (el) => {
    const rect = el.getBoundingClientRect()
    return (
      !!(rect.width && rect.height && el.getClientRects().length) &&
      el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden' &&
      !el.closest('[hidden],[inert]')
    )
  }
  const enabled = (el) =>
    !el.matches(':disabled,[readonly]') && !el.closest('[aria-disabled="true"],[inert]')
  const roots = () => {
    const result = [document]
    for (let i = 0; i < result.length && result.length < 20; i++) {
      const root = result[i]
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) result.push(el.shadowRoot)
        if (el.tagName === 'IFRAME')
          try {
            const doc = el.contentDocument
            if (
              doc &&
              !result.includes(doc) &&
              doc.location.origin === location.origin &&
              !/\/(?:login|passport|auth)(?:\/|$)/i.test(doc.location.pathname)
            )
              result.push(doc)
          } catch {
            /* Cross-origin frames remain owned by the platform. */
          }
        if (result.length >= 20) break
      }
    }
    return result
  }
  const shortLabel = (el) => {
    if (
      el.matches('input,textarea,[contenteditable]') ||
      el.querySelector('input,textarea,[contenteditable]')
    )
      return ''
    const text = (el.innerText || el.textContent || '').trim()
    // Relay only action labels understood by the toolbox.
    return /^(?:立即|确认|确定|提交|选择|设置|更换|上传|编辑|自定义|本地|保存|完成|应用|发布|发表|投稿|封面|视频|图片|裁剪|确定|确认){1,5}$/.test(
      text
    )
      ? text
      : ''
  }
  function inspect(withControls) {
    if (!allowed() || !task) throw new Error('当前标签页已离开投稿入口。')
    const state = {
      url: location.origin + location.pathname,
      controls: [],
      rateLimited: false,
      login: false,
      verification: false,
      previousDraft: false,
      uploadError: false,
      publishingError: false,
      uploading: false,
      accepted: false
    }
    if (withControls) controls.clear()
    for (const root of roots()) {
      const alerts = [...root.querySelectorAll(alertSelector + ',' + modalSelector)].filter(visible)
      const notices = alerts
        .filter(
          (el) => !el.isContentEditable && !el.querySelector('textarea,[contenteditable="true"]')
        )
        .map((el) => (el.innerText || '').slice(0, 600))
      const alert = notices.join(' ')
      // Do not confuse the author's caption with a platform notice.
      const editor = [...root.querySelectorAll('textarea,[contenteditable="true"]')]
        .map((el) => el.value || el.innerText)
        .filter(Boolean)
      let text = (root.body?.innerText ?? root.textContent ?? '').slice(0, 18000)
      for (const value of editor) text = text.split(value).join('')
      state.rateLimited ||=
        /(?:访问|请求|操作)(?:过于|过|太)?频繁|请求过多|too many requests/i.test(
          alert + ' ' + text.slice(0, 2400)
        )
      state.login ||=
        /请先登录|账号未登录|登录已失效|登录视频号助手|扫码登录|请使用.{0,10}扫码登录/.test(
          alert + ' ' + text.slice(0, 1500)
        )
      state.verification ||=
        /安全验证|完成验证|扫码验证|拖动滑块|请输入验证码/.test(alert) ||
        [
          ...root.querySelectorAll(
            'input[type="password"],input[autocomplete="one-time-code"],[class*="captcha"]'
          )
        ].some(visible)
      state.previousDraft ||=
        /是否恢复草稿|是否继续编辑|继续上次投稿|本地浏览器存在.{0,35}未提交/.test(text)
      state.uploading ||= /正在上传|上传中|正在转码|转码中|正在处理视频/.test(text)
      state.uploadError ||=
        /上传失败|转码失败/.test(alert) || /上传失败，请|转码失败，请/.test(text)
      state.publishingError ||= /发布失败|发表失败|提交失败/.test(alert)
      state.accepted ||=
        notices.some((notice) => success.test(notice.trim())) ||
        text.split('\n').some((line) => success.test(line.trim()))
      if (!withControls || state.login || state.verification || state.rateLimited) continue
      for (const el of root.querySelectorAll(controlSelector)) {
        if (state.controls.length >= 500) break
        if (el.matches('input') && !['text', 'search', 'file'].includes(el.type)) continue
        if (
          el.matches('[autocomplete="one-time-code"],[autocomplete*="password"]') ||
          el.closest('[class*="login"],[class*="captcha"]')
        )
          continue
        const attrs = {}
        for (const attr of [
          'role',
          'class',
          'type',
          'accept',
          'placeholder',
          'data-placeholder',
          'title',
          'aria-label',
          'contenteditable'
        ]) {
          if (el.hasAttribute(attr)) attrs[attr] = el.getAttribute(attr).slice(0, 160)
        }
        const name = el.localName
        const text = shortLabel(el)
        if (
          !text &&
          !el.matches('input,textarea,[contenteditable]') &&
          !attrs['aria-label'] &&
          !attrs.title
        )
          continue
        if (!ids.has(el)) ids.set(el, ++sequence)
        const id = ids.get(el)
        controls.set(id, el)
        state.controls.push({ id, name, attrs, text, modal: !!el.closest(modalSelector) })
      }
    }
    return state
  }
  function getControl(id) {
    const el = controls.get(id)
    if (!allowed() || !el?.isConnected || el.ownerDocument.location.origin !== location.origin)
      throw new Error('投稿控件已变化。')
    return el
  }
  function guard() {
    const state = inspect(false)
    if (state.rateLimited) throw new Error('平台提示访问太频繁，已暂停本次操作。')
    if (state.login || state.verification)
      throw new Error('请在 Chrome 中完成平台要求的登录或验证。')
    if (state.previousDraft || state.uploadError) throw new Error('请在创作台处理旧稿或上传错误。')
  }
  function stop() {
    observer?.disconnect()
    observer = undefined
    if (file) void file.writer.abort().catch(() => {})
    file = undefined
    controls.clear()
    task = undefined
    sentReceipt = false
  }
  function watchReceipt() {
    observer?.disconnect()
    const check = () => {
      if (!task || sentReceipt || !allowed()) return
      if (inspect(false).accepted) {
        sentReceipt = true
        void chrome.runtime.sendMessage({ op: 'accepted', job: task.job }).catch(() => {})
        observer?.disconnect()
      }
    }
    let pending = false
    observer = new MutationObserver(() => {
      if (pending) return
      pending = true
      queueMicrotask(() => {
        pending = false
        check()
      })
    })
    for (const root of roots())
      observer.observe(root, { subtree: true, childList: true, characterData: true })
  }
  async function run(message) {
    if (message.op === 'attach') {
      if (!allowed() || (task && task.job !== message.job))
        throw new Error('此页面无法绑定到投稿任务。')
      task = { job: message.job, purpose: message.purpose }
      return inspect(true)
    }
    if (!task || message.job !== task.job) throw new Error('创作页任务已结束。')
    if (message.op === 'detach') {
      stop()
      return
    }
    if (!allowed()) throw new Error('创作台页面已变化。')
    if (message.op === 'snapshot') return inspect(true)
    if (message.op === 'state') {
      const el = getControl(message.control)
      return { visible: visible(el), enabled: enabled(el) }
    }
    if (task.purpose !== 'publish') throw new Error('登录检查只能查看投稿入口。')
    if (message.op === 'fileChunk') {
      if (
        !file ||
        file.offset !== message.offset ||
        typeof message.data !== 'string' ||
        message.data.length > 524288
      )
        throw new Error('素材分块校验失败。')
      const bytes = Uint8Array.fromBase64
        ? Uint8Array.fromBase64(message.data)
        : Uint8Array.from(atob(message.data), (char) => char.charCodeAt(0))
      if (!bytes.length || file.offset + bytes.length > file.size)
        throw new Error('素材大小已变化。')
      const transfer = file
      await transfer.writer.write(bytes)
      transfer.offset += bytes.length
      return
    }
    guard()
    const el = getControl(message.control)
    const view = el.ownerDocument.defaultView
    if (!enabled(el)) throw new Error('创作台控件尚未就绪。')
    if (message.op === 'fileStart') {
      if (
        file ||
        !el.matches('input[type="file"]') ||
        !Number.isSafeInteger(message.size) ||
        message.size < 1 ||
        typeof message.name !== 'string' ||
        /[\\/]/.test(message.name)
      )
        throw new Error('素材信息无效。')
      const stream = new TransformStream()
      const blob = new Response(stream.readable).blob()
      void blob.catch(() => {})
      file = {
        control: message.control,
        offset: 0,
        size: message.size,
        name: message.name,
        mime: message.mime,
        writer: stream.writable.getWriter(),
        blob
      }
      return
    }
    if (message.op === 'fileEnd') {
      const transfer = file
      if (
        !transfer ||
        transfer.offset !== transfer.size ||
        transfer.control !== message.control ||
        !el.matches('input[type="file"]')
      )
        throw new Error('素材尚未传输完整。')
      await transfer.writer.close()
      const blob = await transfer.blob
      if (file !== transfer || blob.size !== transfer.size) throw new Error('素材完整性核对失败。')
      file = undefined
      guard()
      getControl(message.control)
      const files = new view.DataTransfer()
      files.items.add(new view.File([blob], transfer.name, { type: transfer.mime }))
      el.files = files.files
      el.dispatchEvent(new view.Event('input', { bubbles: true }))
      el.dispatchEvent(new view.Event('change', { bubbles: true }))
      return
    }
    if (!visible(el)) throw new Error('目标控件不可见。')
    if (message.op === 'fill') {
      if (
        !el.matches(
          'input[type="text"],input:not([type]),textarea,[contenteditable="true"],[contenteditable=""]'
        )
      )
        throw new Error('当前控件不能填写文案。')
      if (el.maxLength > 0 && message.text.length > el.maxLength)
        throw new Error('文案超出平台字数限制。')
      el.focus()
      if (el.isContentEditable) el.textContent = message.text
      else {
        const proto =
          el.localName === 'textarea'
            ? view.HTMLTextAreaElement.prototype
            : view.HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, message.text)
      }
      el.dispatchEvent(
        new view.InputEvent('input', {
          data: message.text,
          inputType: 'insertText',
          bubbles: true,
          composed: true
        })
      )
      el.dispatchEvent(new view.Event('change', { bubbles: true }))
      if (message.blur) el.blur()
      if (
        (el.isContentEditable ? el.innerText : el.value).replace(/\r\n/g, '\n').trim() !==
        message.text.trim()
      )
        throw new Error('创作台未保留完整文案。')
      return
    }
    if (message.op !== 'click') throw new Error('未识别的投稿操作。')
    const label = shortLabel(el) || el.getAttribute('aria-label') || el.title || ''
    if (
      !/^(?:发布|立即发布|发表|发表视频|立即发表|确认发表|确认发布|确定发布|上传封面|编辑封面|更换封面|设置封面|选择封面|自定义封面|本地上传|本地图片|上传图片|确定|完成|保存|应用|确认|确认裁剪)$/.test(
        label
      )
    )
      throw new Error('创作台按钮与当前操作不符。')
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    const rect = el.getBoundingClientRect()
    const hit = el
      .getRootNode()
      .elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (!hit || (hit !== el && !el.contains(hit))) throw new Error('创作台按钮被遮挡。')
    if (/发布|发表/.test(label) && !inspect(false).accepted) watchReceipt()
    el.click()
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return
    run(message).then(
      (value) => reply({ value }),
      (error) => reply({ error: error.message })
    )
    return true
  })
})()
