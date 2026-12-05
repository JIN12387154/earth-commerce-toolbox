import { setTimeout as delay } from 'node:timers/promises'
import { usesCreatorChrome, type CreatorBrand } from '../../../shared/creator-accounts'
import { getChromeBridge } from '../chrome-creator'
import { ChromeCreatorPage, type ChromePurpose } from '../chrome-creator/page'
import type { DistributionHandoff, DistributionPlatform, WebVideoCreatorStatus } from '../../../shared/distribution'
import { creatorPlatformName, isCreatorPublishOrigin } from '../creator-accounts/pages'
import { openCreatorPublishWindow } from '../creator-accounts/windows'
import { CreatorPublishPage, type CreatorControl, type CreatorSnapshot } from './web-publish-page'
import { observeWebVideoReceipt } from './web-publish-receipt'

export type WebVideoPublishResult =
  | { state: 'submitted'; message: string; workId?: string }
  | { state: 'failed' | 'unknown'; message: string }

export type WebVideoMaterials = Pick<DistributionHandoff, 'job' | 'mediaPaths' | 'coverPath'>

export type WebVideoPublisher = (
  materials: WebVideoMaterials,
  progress: (message: string) => void
) => Promise<WebVideoPublishResult>

interface CreatorForm {
  submit: RegExp
  cover: RegExp
  acceptedRoute?: RegExp
  combinedCaption?: boolean
}

// Creator-page labels verified against MultiPublish (MIT), commit 226d488. See NOTICE.txt.
const forms: Record<DistributionPlatform, CreatorForm> = {
  douyin: {
    submit: /^(发布|立即发布)$/,
    cover: /^(选择封面|设置封面|更换封面|上传封面|编辑封面)$/
  },
  kuaishou: {
    submit: /^(发布|立即发布|提交发布)$/,
    cover: /^(上传封面|设置封面|更换封面|选择封面|编辑封面)$/,
    combinedCaption: true
  },
  xiaohongshu: {
    submit: /^(发布|立即发布)$/,
    cover: /^(上传封面|编辑封面|更换封面|设置封面|选择封面)$/,
    acceptedRoute: /^\/publish\/success(?:\/|$)/
  },
  weixin: {
    submit: /^(发表|发表视频|发布|立即发表)$/,
    cover: /^(更换封面|编辑封面|设置封面|上传封面|自定义封面)$/,
    combinedCaption: true
  },
  bilibili: {
    submit: /^(立即投稿|投稿|提交投稿)$/,
    cover: /^(添加主封面|封面设置|更换封面|上传封面|编辑封面)$/,
    acceptedRoute: /^\/platform\/upload\/video\/success(?:\/|$)/
  }
}

const editorTimeout = 30 * 60_000
const controlTimeout = 45_000
const videoAccept = /video|\.(?:mp4|mov|avi|mkv|webm|m4v|flv|mpeg)\b/i
const imageAccept = /image|\.(?:jpg|jpeg|png|webp)\b/i
const loginMessage = '请先点「登录创作台」完成该平台的网页登录，再重新发布。'
const verificationMessage = '创作台要求完成验证。请登录对应平台并完成页面验证。'

function action(control: CreatorControl): boolean {
  return (
    control.name === 'button' ||
    /-button$/.test(control.name) ||
    control.attrs.role === 'button' ||
    control.attrs.role === 'tab' ||
    /button|btn|upload|cover|option|category|zone/i.test(control.attrs.class ?? '')
  )
}

function label(control: CreatorControl): string {
  return (
    [control.text, control.attrs['aria-label'], control.attrs.title]
      .find((text) => text?.trim())
      ?.trim() ?? ''
  )
}

function hint(control: CreatorControl): string {
  return [
    control.attrs.placeholder,
    control.attrs['data-placeholder'],
    control.attrs['aria-label'],
    control.attrs.title
  ]
    .filter(Boolean)
    .join(' ')
}

function editable(control: CreatorControl): boolean {
  return (
    control.name === 'textarea' ||
    (control.name === 'input' && ['', 'text', 'search'].includes(control.attrs.type ?? '')) ||
    (Object.hasOwn(control.attrs, 'contenteditable') && control.attrs.contenteditable !== 'false')
  )
}

type CreatorFormPage = Pick<CreatorPublishPage, 'platform' | 'snapshot' | 'fill' | 'click' | 'enter' | 'chooseFile'> & {
  state(control: CreatorControl): Promise<{ visible: boolean; enabled: boolean } | undefined>
}

async function openWorkspace(brand: CreatorBrand, platform: DistributionPlatform, signal: AbortSignal, purpose: ChromePurpose) {
  if (usesCreatorChrome(platform) && getChromeBridge().status(brand.id).paired) {
    const page = new ChromeCreatorPage(getChromeBridge().connection(brand.id), platform, purpose, signal)
    try { await page.attach() } catch (error) { await page.close(); throw error }
    return { page, close: () => page.close(), receipt: async () => undefined }
  }
  const window = await openCreatorPublishWindow(brand, platform, signal, purpose)
  const close = (): void => { if (!window.isDestroyed()) window.destroy() }
  const page = new CreatorPublishPage(window.webContents, platform, signal)
  try { await page.attach() } catch (error) { close(); throw error }
  return { page, close, receipt: () => observeWebVideoReceipt(window.webContents, page) }
}

function assertWorkspace(snapshot: CreatorSnapshot): void {
  if (snapshot.rateLimited) throw new Error('平台提示访问太频繁，已暂停本次操作。请按平台提示稍后再试。')
  if (snapshot.login) throw new Error(loginMessage)
  if (snapshot.verification) throw new Error(verificationMessage)
  if (snapshot.previousDraft)
    throw new Error('创作台恢复了旧稿。请在创作台核对并处理旧稿，再重新发布。')
  if (snapshot.uploadError) throw new Error('创作台报告视频上传或转码失败。')
}

async function waitFor<T>(
  page: CreatorFormPage,
  signal: AbortSignal,
  timeout: number,
  pick: (snapshot: CreatorSnapshot) => T | undefined | Promise<T | undefined>
): Promise<T | undefined> {
  const deadline = Date.now() + timeout
  do {
    signal.throwIfAborted()
    const snapshot = await page.snapshot()
    assertWorkspace(snapshot)
    const value = await pick(snapshot)
    if (value !== undefined) return value
    await delay(800, undefined, { signal })
  } while (Date.now() < deadline)
  return undefined
}

async function visibleControl(
  page: CreatorFormPage,
  snapshot: CreatorSnapshot,
  test: (control: CreatorControl) => boolean
): Promise<CreatorControl | undefined> {
  const matches = snapshot.controls.filter(test)
  // Real buttons take precedence over a wrapper that contains the same label.
  matches.sort((a, b) => Number(b.name === 'button') - Number(a.name === 'button'))
  for (const control of matches) {
    const state = await page.state(control)
    if (state?.visible && state.enabled) return control
  }
  return undefined
}

async function uploadInput(
  page: CreatorFormPage,
  snapshot: CreatorSnapshot,
  kind: 'video' | 'image'
): Promise<CreatorControl | undefined> {
  const inputs = snapshot.controls.filter(
    ({ name, attrs }) => name === 'input' && attrs.type === 'file'
  )
  const supported = kind === 'video' ? videoAccept : imageAccept
  const known = inputs.filter(({ attrs }) => supported.test(attrs.accept ?? ''))
  const candidates =
    known.length || kind === 'image' ? known : inputs.filter(({ attrs }) => !attrs.accept)
  if (!known.length && candidates.length !== 1) return undefined
  const preferred =
    kind === 'image' && candidates.some(({ modal }) => modal)
      ? candidates.filter(({ modal }) => modal)
      : candidates
  for (const input of preferred) if ((await page.state(input))?.enabled) return input
  return undefined
}

async function fillDraft(
  page: CreatorFormPage,
  form: CreatorForm,
  { job }: WebVideoMaterials,
  signal: AbortSignal
): Promise<void> {
  const fields = await waitFor(page, signal, editorTimeout, async (snapshot) => {
    const title = await visibleControl(
      page,
      snapshot,
      (control) => editable(control) && /标题|作品名称|视频名称|0[～~-]30/.test(hint(control))
    )
    const description =
      (await visibleControl(
        page,
        snapshot,
        (control) =>
          editable(control) &&
          control.id !== title?.id &&
          /简介|描述|正文|文案|作品介绍|说点什么|相关信息/.test(hint(control))
      )) ??
      (await visibleControl(
        page,
        snapshot,
        (control) =>
          control.id !== title?.id &&
          (control.name === 'textarea' || Object.hasOwn(control.attrs, 'contenteditable')) &&
          !/标签|分区|话题|声明|评论/.test(hint(control))
      ))
    if (!title && !(form.combinedCaption && description)) return undefined
    if (job.body && !description) return undefined
    return { title, description }
  })
  if (!fields) throw new Error('等待创作台编辑表单超时。')
  const { title, description } = fields
  if (title) await page.fill(title, job.title)
  if (description) {
    const caption = title ? job.body : [job.title, job.body].filter(Boolean).join('\n\n')
    await page.fill(description, caption)
  }
  if (page.platform === 'bilibili') {
    const tags = [
      ...new Set([...job.body.matchAll(/#([^\s#，。！？、]+)/g)].map((match) => match[1]))
    ].slice(0, 10)
    const tag = await visibleControl(
      page,
      await page.snapshot(),
      (control) => editable(control) && /添加标签|创建标签|输入标签|按回车/.test(hint(control))
    )
    if (tag) {
      for (const text of tags.length ? tags : [Array.from(job.title).slice(0, 20).join('')]) {
        await page.fill(tag, text, false)
        await page.enter()
      }
    }
    if (job.bilibiliCategory) await selectBilibiliCategory(page, job.bilibiliCategory, signal)
  }
}

async function selectBilibiliCategory(
  page: CreatorFormPage,
  path: string,
  signal: AbortSignal
): Promise<void> {
  const parts = path
    .split(/[\/／]/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) return
  const picker = await waitFor(page, signal, controlTimeout, (snapshot) =>
    visibleControl(
      page,
      snapshot,
      (control) =>
        /请选择分区|选择分区|投稿分区/.test(`${hint(control)} ${label(control)}`) &&
        (action(control) || editable(control) || control.attrs.role === 'combobox')
    )
  )
  if (!picker) throw new Error('未找到 B站分区控件。')
  await page.click(picker)
  for (const part of parts) {
    const option = await waitFor(page, signal, controlTimeout, (snapshot) =>
      visibleControl(
        page,
        snapshot,
        (control) =>
          label(control) === part &&
          (control.attrs.role === 'option' || action(control) || control.name === 'li')
      )
    )
    if (!option) throw new Error('创作台找不到设置中的 B站分区，请核对分区名称。')
    await page.click(option)
  }
}

async function uploadCover(
  page: CreatorFormPage,
  form: CreatorForm,
  path: string,
  signal: AbortSignal
): Promise<void> {
  const snapshot = await page.snapshot()
  assertWorkspace(snapshot)
  let file = await uploadInput(page, snapshot, 'image')
  if (!file) {
    const open = await waitFor(page, signal, controlTimeout, (state) =>
      visibleControl(page, state, (control) => action(control) && form.cover.test(label(control)))
    )
    if (!open) throw new Error('创作台没有出现自选封面入口。')
    await page.click(open)
    let choseLocal = false
    file = await waitFor(page, signal, controlTimeout, async (state) => {
      const input = await uploadInput(page, state, 'image')
      if (input) return input
      if (choseLocal) return undefined
      const local = await visibleControl(
        page,
        state,
        (control) =>
          action(control) &&
          control.modal &&
          /^(本地上传|本地图片|上传图片|自定义封面)$/.test(label(control))
      )
      if (local) {
        choseLocal = true
        await page.click(local)
      }
      return undefined
    })
  }
  if (!file) throw new Error('创作台没有出现封面图片上传框。')
  await page.chooseFile(file, path)
  if (file.modal) {
    const save = await waitFor(page, signal, controlTimeout, (state) =>
      visibleControl(
        page,
        state,
        (control) =>
          action(control) &&
          control.modal &&
          /^(确定|完成|保存|应用|确认|确认裁剪)$/.test(label(control))
      )
    )
    if (!save) throw new Error('创作台封面预览尚未就绪。')
    await page.click(save)
  }
}

function creatorError(failure: unknown): string {
  return failure instanceof Error && /[\u3400-\u9fff]/.test(failure.message)
    ? failure.message
    : '暂时无法连接创作台，请检查平台连接。'
}

export async function checkWebVideoCreator(
  brand: CreatorBrand,
  platform: DistributionPlatform,
  signal: AbortSignal
): Promise<WebVideoCreatorStatus> {
  const timeout = AbortSignal.timeout(30_000)
  const checking = AbortSignal.any([signal, timeout])
  try {
    const workspace = await openWorkspace(brand, platform, checking, 'check')
    try {
      const { page } = workspace
      const input = await waitFor(page, checking, 15_000, (state) => uploadInput(page, state, 'video'))
      return input
        ? { ready: true, message: '已登录，可以自动发布视频。' }
        : { ready: false, message: '创作台暂未出现上传入口。请检查网页登录和创作权限。' }
    } finally {
      await workspace.close()
    }
  } catch (failure) {
    return { ready: false, message: timeout.aborted ? '30 秒内未收到创作台响应。请打开该平台创作台后再检查。' : creatorError(failure) }
  }
}

export function publishWebVideo(brand: CreatorBrand, signal: AbortSignal): WebVideoPublisher {
  return async (materials, progress) => {
    const { job } = materials
    const platform = creatorPlatformName(job.platform)
    const form = forms[job.platform]
    const video = materials.mediaPaths[0]
    if (!video) return { state: 'failed', message: '请选择一条本机成片。' }
    let attempted = false
    try {
      const workspace = await openWorkspace(brand, job.platform, signal, 'publish')
      try {
        const { page } = workspace
        const input = await waitFor(page, signal, controlTimeout, (state) =>
          uploadInput(page, state, 'video')
        )
        if (!input) throw new Error('创作台没有出现视频上传框。请检查网页登录和创作权限。')
        progress('正在上传成片并填写文案。')
        await page.chooseFile(input, video)
        await fillDraft(page, form, materials, signal)
        if (materials.coverPath) {
          progress('正在应用稿件选好的封面。')
          await uploadCover(page, form, materials.coverPath, signal)
        }
        progress('等待创作台完成视频处理。')
        const submit = await waitFor(page, signal, editorTimeout, (state) =>
          state.uploading
            ? undefined
            : visibleControl(
                page,
                state,
                (control) => !control.modal && action(control) && form.submit.test(label(control))
              )
        )
        if (!submit) throw new Error('创作台尚未启用发布按钮。请核对视频规格和必填项。')
        const before = await page.snapshot()
        assertWorkspace(before)
        const receipt = await workspace.receipt()
        try {
          progress('正在提交发布并等待平台回执。')
          attempted = true
          receipt?.start()
          await page.click(submit)
          const deadline = Date.now() + 90_000
          let confirmed = false
          do {
            const result = receipt?.result()
            if (result?.accepted === true)
              return {
                state: 'submitted',
                message: `${platform}已受理，作品可见状态以平台审核为准。`,
                workId: result.workId
              }
            if (result?.accepted === false)
              return { state: 'failed', message: `${platform}拒绝了本次发布（${result.code}）。` }
            const state = await page.snapshot()
            if (state.rateLimited) return { state: 'unknown', message: '提交后平台提示访问太频繁。请稍后核对作品列表，避免重复投稿。' }
            if (state.login || state.verification)
              return {
                state: 'unknown',
                message: '提交后创作台要求登录或验证。请先到作品列表核对。'
              }
            const newSuccessPage =
              state.url !== before.url &&
              isCreatorPublishOrigin(job.platform, state.url) &&
              !!form.acceptedRoute?.test(new URL(state.url).pathname)
            if ((!before.accepted && state.accepted) || newSuccessPage) {
              return { state: 'submitted', message: `${platform}网页已确认受理。` }
            }
            if (state.publishingError)
              return { state: 'failed', message: `${platform}网页报告发布失败。` }
            if (!confirmed && !receipt?.seenRequest()) {
              const confirm = await visibleControl(
                page,
                state,
                (control) =>
                  control.id !== submit.id &&
                  control.modal &&
                  action(control) &&
                  /^(确认发布|确认投稿|确认发表|确定发布)$/.test(label(control))
              )
              if (confirm) {
                confirmed = true
                await page.click(confirm)
              }
            }
            await delay(800, undefined, { signal })
          } while (Date.now() < deadline)
          return { state: 'unknown', message: '已点击发布，平台回执暂未核实。请先到作品列表核对。' }
        } finally {
          receipt?.stop()
        }
      } finally {
        await workspace.close()
      }
    } catch (failure) {
      if (attempted)
        return { state: 'unknown', message: '提交已尝试，回执暂未核实。请先到作品列表核对。' }
      return { state: 'failed', message: creatorError(failure) }
    }
  }
}
