// Standard biliup submission IDs, also used in social-auto-upload's VideoZoneTypes.
export const bilibiliPartitions = [
  { id: '230', group: '科技', name: '软件应用' },
  { id: '231', group: '科技', name: '计算机技术' },
  { id: '201', group: '知识', name: '科学科普' },
  { id: '207', group: '知识', name: '财经商业' },
  { id: '208', group: '知识', name: '校园学习' },
  { id: '209', group: '知识', name: '职业职场' },
  { id: '229', group: '知识', name: '设计·创意' },
  { id: '249', group: '运动', name: '足球' }
]

// 1.10 drafts could contain a category name instead of the numeric submission ID.
export function bilibiliPartitionId(value?: string): string | undefined {
  const text = value?.trim()
  if (!text) return undefined
  if (/^[1-9]\d{0,5}$/.test(text)) return text
  const path = text.replace(/\s+/g, '').replace(/／/g, '/')
  return bilibiliPartitions.find(({ group, name }) => path === name || path === group + '/' + name)
    ?.id
}
