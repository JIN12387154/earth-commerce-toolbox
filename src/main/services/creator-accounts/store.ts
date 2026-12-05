import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname } from 'node:path'
import {
  CREATOR_ACCOUNT_PLATFORMS,
  OWNER_CREATOR_ID,
  isCreatorPlatform,
  type CreatorBrand,
  type CreatorState
} from '../../../shared/creator-accounts'

const idPattern = /^(owner|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/

export function isBrandId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value)
}

export function accountInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('行业档案参数无效。')
  return value as Record<string, unknown>
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.includes('\0') || [...value.trim()].length > max)
    throw new Error(`请输入最多 ${max} 个字符。`)
  return value.trim()
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

function nameOf(value: unknown): string {
  const name = cleanText(value, 40)
  if (!name || hasControlCharacter(name)) throw new Error('请输入有效的行业档案名称。')
  return name
}

function labelOf(value: unknown): string {
  const label = cleanText(value, 100)
  if (hasControlCharacter(label)) throw new Error('平台账号备注须使用单行文字。')
  return label
}

function defaultState(): CreatorState {
  return {
    activeId: OWNER_CREATOR_ID,
    brands: [{ id: OWNER_CREATOR_ID, name: '机主', style: '', labels: {} }]
  }
}

function readState(path: string): CreatorState {
  let serialized: string
  try {
    serialized = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultState()
    throw new Error('本机行业档案暂时无法读取。')
  }
  try {
    const raw = accountInput(JSON.parse(serialized))
    const ids = new Set<string>()
    if (!Array.isArray(raw.brands) || !isBrandId(raw.activeId)) throw new Error()
    const brands = raw.brands.map((item: unknown): CreatorBrand => {
      const brand = accountInput(item)
      const labels = accountInput(brand.labels)
      if (!isBrandId(brand.id) || ids.has(brand.id)) throw new Error()
      ids.add(brand.id)
      return {
        id: brand.id,
        name: nameOf(brand.name),
        style: cleanText(brand.style, 2000),
        labels: Object.fromEntries(
          CREATOR_ACCOUNT_PLATFORMS.filter((platform) => Object.hasOwn(labels, platform)).map(
            (platform) => [platform, labelOf(labels[platform])]
          )
        )
      }
    })
    if (!ids.has(raw.activeId) || !ids.has(OWNER_CREATOR_ID)) throw new Error()
    return { activeId: raw.activeId, brands }
  } catch {
    throw new Error('本机行业档案无法核对，请检查档案文件后重试。')
  }
}

export class CreatorAccountStore {
  private state: CreatorState
  private activeOperations = 0

  constructor(private readonly path: string) {
    this.state = readState(path)
  }

  private save(next: CreatorState): CreatorState {
    const temporary = this.path + '.' + randomUUID() + '.tmp'
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      const file = openSync(temporary, 'wx', 0o600)
      try {
        writeFileSync(file, JSON.stringify(next), 'utf8')
        fsyncSync(file)
      } finally {
        closeSync(file)
      }
      renameSync(temporary, this.path)
    } catch {
      try {
        rmSync(temporary, { force: true })
      } catch {
        // A failed save leaves the current in-memory state and saved file intact.
      }
      throw new Error('行业档案保存失败，请检查本机存储后重试。')
    }
    this.state = next
    return this.list()
  }

  list(): CreatorState {
    return structuredClone(this.state)
  }

  private find(brandId: unknown): CreatorBrand {
    const brand = this.state.brands.find((item) => item.id === brandId)
    if (!brand) throw new Error('未找到这个行业档案。')
    return brand
  }

  requireActive(brandId: unknown): CreatorBrand {
    if (brandId !== this.state.activeId) throw new Error('当前行业档案已切换，请重新发起操作。')
    return structuredClone(this.find(brandId))
  }

  async withActive<T>(
    brandId: unknown,
    operation: (brand: CreatorBrand) => Promise<T>
  ): Promise<T> {
    const brand = this.requireActive(brandId)
    this.activeOperations++
    try {
      return await operation(brand)
    } finally {
      this.activeOperations--
    }
  }

  create(input: unknown): CreatorState {
    const raw = accountInput(input)
    const brand = {
      id: randomUUID(),
      name: nameOf(raw.name),
      style: cleanText(raw.style, 2000),
      labels: {}
    }
    return this.save({ ...this.state, brands: [...this.state.brands, brand] })
  }

  update(input: unknown): CreatorState {
    const raw = accountInput(input)
    const brand = this.find(raw.brandId)
    return this.replace({ ...brand, name: nameOf(raw.name), style: cleanText(raw.style, 2000) })
  }

  setLabel(input: unknown): CreatorState {
    const raw = accountInput(input)
    const brand = this.find(raw.brandId)
    if (!isCreatorPlatform(raw.platform)) throw new Error('创作平台无效。')
    const label = labelOf(raw.label)
    const labels = { ...brand.labels }
    if (label) labels[raw.platform] = label
    else delete labels[raw.platform]
    return this.replace({ ...brand, labels })
  }

  switchTo(brandId: unknown): CreatorState {
    const brand = this.find(brandId)
    if (brand.id === this.state.activeId) return this.list()
    if (this.activeOperations) throw new Error('当前行业档案有操作正在进行，请完成后再切换。')
    return this.save({ ...this.state, activeId: brand.id })
  }

  private replace(brand: CreatorBrand): CreatorState {
    return this.save({
      ...this.state,
      brands: this.state.brands.map((item) => (item.id === brand.id ? brand : item))
    })
  }
}
