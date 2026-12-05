export const coverTemplateIds = [
  'editorial',
  'portrait',
  'notes',
  'signal',
  'dossier',
  'collage'
] as const
export type CoverTemplateId = (typeof coverTemplateIds)[number]

export interface CoverRecipe {
  title: string
  subtitle: string
  template: CoverTemplateId | 'auto'
  sourceId: string | null
  useModel?: boolean
  lastCoverId?: string
  /** Relative to the first frame of the source video. Omit for older drafts and photos. */
  frameTimeMs?: number
  highlights?: string[]
  /** Normalized coordinates in the source image or video frame, measured from the top left. */
  focus?: { x: number; y: number }
}

export interface CoverPlan {
  template: CoverTemplateId
  via: 'model' | 'local'
  reason: string
}

export function isCoverTemplateId(value: unknown): value is CoverTemplateId {
  return coverTemplateIds.some((template) => template === value)
}

export function chooseLocalCoverTemplate(
  title: string,
  subtitle: string,
  hasSource: boolean
): CoverTemplateId {
  const copy = title + '\n' + subtitle
  if (
    /(教程|数码|软件|编程|代码|设置|剪辑|工具箱|电脑|手机|工作台|[a-z0-9]+\.exe|\b(?:AI|API|PC|3D)\b)/i.test(
      copy
    )
  )
    return hasSource ? 'dossier' : 'signal'
  if (/(访谈|采访|对谈|专访|人物|我的故事|我的一天)/.test(copy))
    return hasSource ? 'collage' : 'portrait'
  if (/(步骤|清单|笔记|手记|技巧|方法|攻略|配方|指南|怎么做|复盘)/.test(copy))
    return hasSource ? 'collage' : 'notes'
  if (hasSource && /(干货|详解|讲解|解析|重点|知识|原理)/.test(copy)) return 'dossier'
  if (hasSource && /(生活|好物|打卡|记录|旅行|做饭|日常|探店|日记)/.test(copy)) return 'collage'
  return hasSource ? 'dossier' : 'editorial'
}
