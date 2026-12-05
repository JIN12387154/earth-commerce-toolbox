import type { WebContents } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import type { DistributionPlatform } from '../../../shared/distribution'
import { isCreatorLoginAddress, isCreatorPublishOrigin } from '../creator-accounts/pages'
import { creatorNeedsLogin } from '../creator-accounts/windows'

interface DomNode {
  backendNodeId: number
  nodeName: string
  nodeValue: string
  documentURL?: string
  attributes?: string[]
  children?: DomNode[]
  shadowRoots?: DomNode[]
  contentDocument?: DomNode
}

export interface CreatorControl {
  id: number
  name: string
  attrs: Record<string, string>
  text: string
  modal: boolean
}

interface PageSignals {
  rateLimited: boolean
  login: boolean
  verification: boolean
  previousDraft: boolean
  uploadError: boolean
  publishingError: boolean
  uploading: boolean
  accepted: boolean
}

export interface CreatorSnapshot extends PageSignals {
  controls: CreatorControl[]
  url: string
}

const noSignals: PageSignals = {
  rateLimited: false,
  login: false,
  verification: false,
  previousDraft: false,
  uploadError: false,
  publishingError: false,
  uploading: false,
  accepted: false
}

const pageSignals = `(() => {
  const text = (document.body?.innerText ?? '').slice(0, 24000)
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden'
  const panels = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="alert"], [role="status"], [aria-live], [class*="toast"], [class*="captcha"], [class*="verify-modal"]')].filter(visible)
  const alerts = panels.map(node => (node.innerText ?? '').slice(0, 600)).slice(0, 30).join(' ')
  const loginForm = [...document.querySelectorAll('#login-form, .login-box-container, [class*="login-box"], [class*="login-container"], img[alt*="扫码"]')].some(visible)
  return {
    login: (loginForm && /登录|扫一扫/.test(text)) || /请先登录|账号未登录|登录已失效/.test(alerts) || /^\\s*(登录|扫码登录|欢迎登录)[\\s\\S]{0,120}$/.test(text) ||
      (location.hostname === 'channels.weixin.qq.com' && /登录视频号助手/.test(text.slice(0, 2000))),
    rateLimited: /(?:访问|操作|请求)(?:过于|过|太)?频繁|请求过多|too many requests/i.test(alerts || text.slice(0, 1500)),
    verification: /安全验证|完成验证|扫码验证|短信验证码|拖动滑块|请输入验证码/.test(alerts),
    previousDraft: /本地浏览器存在.{0,35}未提交|继续上次投稿|是否恢复草稿|是否继续编辑/.test(text),
    uploadError: /上传失败|转码失败|无视频流信息/.test(alerts) || /上传失败，请|转码失败，请|上传失败，重新上传/.test(text),
    publishingError: /发布失败|投稿失败|发表失败|提交失败/.test(alerts),
    uploading: /正在上传|上传中[.·…\\s]|正在转码|转码中[.·…\\s]|正在处理视频/.test(text),
    accepted: /发布成功|稿件投递成功|投稿成功|发表成功|作品已提交审核|已提交审核|提交成功/.test(alerts) || /作品发布成功|稿件投递成功|作品已提交审核/.test(text)
  }
})()`

function attributes(node: DomNode): Record<string, string> {
  const result: Record<string, string> = Object.create(null)
  const values = node.attributes ?? []
  for (let index = 0; index < values.length; index += 2) result[values[index]] = values[index + 1]
  return result
}

function shortText(node: DomNode, budget = 5): string {
  if (node.nodeName === '#text') return node.nodeValue.slice(0, 100)
  if (budget <= 0) return ''
  return [...(node.children ?? []), ...(node.shadowRoots ?? [])]
    .slice(0, 9)
    .map((child) => shortText(child, budget - 1))
    .join('')
    .slice(0, 120)
}

function collectControls(
  node: DomNode,
  platform: DistributionPlatform,
  output: CreatorControl[],
  inModal = false
): void {
  const attrs = attributes(node)
  const modal =
    inModal ||
    attrs.role === 'dialog' ||
    attrs['aria-modal'] === 'true' ||
    /(^|[-_\s])(?:modal|dialog)($|[-_\s])/i.test(attrs.class ?? '')
  const name = node.nodeName.toLowerCase()
  if (
    ['input', 'textarea', 'button', 'label', 'a'].includes(name) ||
    ['button', 'tab', 'option', 'combobox', 'radio'].includes(attrs.role) ||
    (Object.hasOwn(attrs, 'contenteditable') && attrs.contenteditable !== 'false') ||
    /(?:^|-)button$/.test(name) ||
    (['div', 'span', 'li'].includes(name) &&
      /btn|button|option|upload|cover|recommend|select|category|zone|tag-item/i.test(
        attrs.class ?? ''
      ))
  ) {
    output.push({ id: node.backendNodeId, name, attrs, text: shortText(node).trim(), modal })
  }
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    collectControls(child, platform, output, modal)
  }
  if (
    node.contentDocument?.documentURL &&
    isCreatorPublishOrigin(platform, node.contentDocument.documentURL)
  ) {
    collectControls(node.contentDocument, platform, output, modal)
  }
}

const stateFunction = `function () {
  const view = this.ownerDocument.defaultView
  const rect = this.getBoundingClientRect()
  return {
    url: this.ownerDocument.location.href,
    visible: !!this.getClientRects().length && rect.width > 0 && rect.height > 0 &&
      view.getComputedStyle(this).visibility !== 'hidden' && !this.closest('[hidden], [inert]'),
    enabled: !this.matches(':disabled, [aria-disabled="true"], [readonly]') &&
      !this.closest('[aria-disabled="true"], [inert]'),
    value: typeof this.value === 'string' ? this.value : (this.innerText ?? this.textContent ?? ''),
    limit: typeof this.maxLength === 'number' ? this.maxLength : -1,
    file: this.matches('input[type="file"]')
  }
}`

interface ControlState {
  url: string
  visible: boolean
  enabled: boolean
  value: string
  limit: number
  file: boolean
}

const setTextFunction = `function (value, blur) {
  this.focus()
  if (this.isContentEditable) {
    this.textContent = value
  } else {
    const prototype = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    if (!setter) return false
    setter.call(this, value)
  }
  this.dispatchEvent(new InputEvent('input', {data:value, inputType:'insertText', bubbles:true, composed:true}))
  this.dispatchEvent(new Event('change', {bubbles:true, composed:true}))
  if (blur) this.blur()
  return true
}`

const hitTest = `function () {
  const rect = this.getBoundingClientRect()
  const root = this.getRootNode()
  const hit = root.elementFromPoint?.(rect.left + rect.width / 2, rect.top + rect.height / 2)
  return !!hit && (hit === this || this.contains(hit))
}`

export class CreatorPublishPage {
  constructor(
    private readonly contents: WebContents,
    readonly platform: DistributionPlatform,
    private readonly signal: AbortSignal
  ) {}

  async attach(): Promise<void> {
    this.signal.throwIfAborted()
    if (!this.contents.debugger.isAttached()) this.contents.debugger.attach('1.3')
    await this.command('DOM.enable')
  }

  async command<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
    this.signal.throwIfAborted()
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        this.contents.debugger.sendCommand(method, params) as Promise<T>,
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('等待创作台控件响应超时。')), 10_000)
        })
      ])
    } finally {
      clearTimeout(timeout)
    }
  }

  private currentPage(): string {
    const url = this.contents.getURL()
    if (creatorNeedsLogin(this.contents) || !isCreatorPublishOrigin(this.platform, url) ||
        isCreatorLoginAddress(this.platform, url)) throw new Error('请先登录该平台的官方创作台。')
    return url
  }

  async snapshot(): Promise<CreatorSnapshot> {
    this.signal.throwIfAborted()
    const url = this.contents.getURL()
    if (
      creatorNeedsLogin(this.contents) || !isCreatorPublishOrigin(this.platform, url) ||
      isCreatorLoginAddress(this.platform, url)
    )
      return { url, controls: [], ...noSignals, login: true }
    const [document, signals] = await Promise.all([
      this.command<{ root: DomNode }>('DOM.getDocument', { depth: -1, pierce: true }),
      this.command<{ result: { value?: PageSignals } }>('Runtime.evaluate', {
        expression: pageSignals,
        returnByValue: true
      })
    ])
    if (this.contents.getURL() !== url) return { url, controls: [], ...noSignals }
    const controls: CreatorControl[] = []
    collectControls(document.root, this.platform, controls)
    return { url, controls, ...(signals.result.value ?? noSignals) }
  }

  private async readNode<T>(
    control: CreatorControl,
    functionDeclaration: string,
    args: unknown[] = []
  ): Promise<T | undefined> {
    this.currentPage()
    const { object } = await this.command<{ object: { objectId?: string } }>('DOM.resolveNode', {
      backendNodeId: control.id
    })
    if (!object.objectId) return undefined
    try {
      const response = await this.command<{ result: { value?: T } }>('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration,
        arguments: args.map((value) => ({ value })),
        returnByValue: true
      })
      return response.result.value
    } finally {
      void this.command('Runtime.releaseObject', { objectId: object.objectId }).catch(
        () => undefined
      )
    }
  }

  async state(control: CreatorControl): Promise<ControlState | undefined> {
    const value = await this.readNode<ControlState>(control, stateFunction).catch(() => undefined)
    return value && isCreatorPublishOrigin(this.platform, value.url) ? value : undefined
  }

  async chooseFile(control: CreatorControl, file: string): Promise<void> {
    const state = await this.state(control)
    if (!state?.file || !state.enabled) throw new Error('未核对到对应的素材上传控件。')
    this.currentPage()
    await this.command('DOM.setFileInputFiles', { backendNodeId: control.id, files: [file] })
  }

  async fill(control: CreatorControl, text: string, blur = true): Promise<void> {
    const state = await this.state(control)
    if (!state?.visible || !state.enabled) throw new Error('稿件输入框已变化，请重试。')
    if (state.limit > 0 && text.length > state.limit)
      throw new Error(`当前字段最多 ${state.limit} 字，请调整对应平台的文案。`)
    const matches = async (): Promise<boolean> =>
      (await this.state(control))?.value.replace(/\r\n/g, '\n').trim() === text.trim()
    if (!(await matches())) {
      await this.command('DOM.focus', { backendNodeId: control.id })
      await this.key('a', 'KeyA', 65, 2)
      await this.key('Backspace', 'Backspace', 8)
      if (text) await this.command('Input.insertText', { text })
    } else if (!blur) await this.command('DOM.focus', { backendNodeId: control.id })
    if (!(await matches())) await this.readNode(control, setTextFunction, [text, false])
    if (blur) await this.readNode(control, 'function () { this.blur() }')
    if (!(await matches())) throw new Error('创作台未保留完整的稿件文案。')
  }

  async enter(): Promise<void> {
    await this.key('Enter', 'Enter', 13)
  }

  private async key(key: string, code: string, keyCode: number, modifiers = 0): Promise<void> {
    this.currentPage()
    const parameters = {
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers
    }
    await this.command('Input.dispatchKeyEvent', { type: 'keyDown', ...parameters })
    await this.command('Input.dispatchKeyEvent', { type: 'keyUp', ...parameters })
  }

  async click(control: CreatorControl): Promise<void> {
    const state = await this.state(control)
    if (!state?.visible || !state.enabled) throw new Error('创作台按钮已变化，请重试。')
    await this.command('DOM.scrollIntoViewIfNeeded', { backendNodeId: control.id })
    if (!(await this.readNode(control, hitTest))) throw new Error('创作台按钮被其他窗口遮挡。')
    const { quads } = await this.command<{ quads: number[][] }>('DOM.getContentQuads', {
      backendNodeId: control.id
    })
    const quad = quads[0]
    if (!quad || quad.length !== 8) throw new Error('无法定位创作台按钮。')
    const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4
    const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4
    // Move onto the control after scrolling so Chromium can update its input hit target.
    await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 })
    await delay(160, undefined, { signal: this.signal })
    if (!(await this.readNode(control, hitTest))) throw new Error('创作台按钮位置已变化，请重试。')
    this.currentPage()
    await this.command('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      button: 'left',
      buttons: 1,
      clickCount: 1,
      x,
      y
    })
    await this.command('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      button: 'left',
      buttons: 0,
      clickCount: 1,
      x,
      y
    })
  }
}
