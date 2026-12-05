import { describe, expect, it } from 'vitest'
import { suggestCoverHighlights } from './cover-highlights'

describe('封面正文要点', () => {
  it('保留原句和顺序，跳过重复标题、已用句及单独的话题', () => {
    const text =
      '这笔钱退了吗？\n先看订单\n1. 退款申请 ≠ 实际退款\n先核对口径，再做 PPT。先核对口径，再做 PPT。\n#工作方法\n- 两种状态分别记录\n额外要点'
    expect(suggestCoverHighlights(text, '这笔钱退了吗', '先看订单')).toEqual([
      '退款申请 ≠ 实际退款',
      '先核对口径，再做 PPT。',
      '两种状态分别记录'
    ])
  })

  it('不会把网址参数或截断的长句当作要点', () => {
    const text = 'https://example.com/?topic=slide\n' + '正文很长'.repeat(12) + '\n@我的账号'
    expect(suggestCoverHighlights(text, '', '')).toEqual([])
  })
})
