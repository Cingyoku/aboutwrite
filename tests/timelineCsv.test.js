// 时间轴 CSV 往返测试：章节 ID 列 + 分支两列（所属分支 / 分叉点 #主线序号）
import { describe, it, expect } from 'vitest'
import { timelineToCsv, parseTableText, detectTableKind, parseTimelineTable } from '../src/renderer/export.js'

describe('timeline csv roundtrip with doc ids and branches', () => {
  const doc1 = { id: 'd1', type: 'doc', title: '第一章', content: '' }
  const doc2 = { id: 'd2', type: 'doc', title: '第、二章', content: '' } // 标题含「、」，仅靠 ID 才能完整复原
  const tl = {
    title: '主线',
    segments: [
      { id: 's1', time: '一', event: '事件一', desc: '', docLinks: ['d1'], personLinks: [] },
      { id: 's2', time: '二', event: '事件二', desc: '', docLinks: ['d2'], personLinks: [] }
    ],
    branches: [
      {
        id: 'b1',
        title: 'IF线',
        fromSegId: 's1',
        segments: [{ id: 'bs1', time: '', event: '分支事件', desc: '', docLinks: ['d1', 'd2'], personLinks: [] }]
      },
      {
        id: 'b2',
        title: '死线',
        fromSegId: 'ghost',
        segments: [{ id: 'bs2', time: '', event: '无分叉分支', desc: '', docLinks: [], personLinks: [] }]
      }
    ]
  }
  const article = { children: [doc1, doc2] }

  it('exports doc-id and branch columns; imports and restores ids + branches', () => {
    const csv = timelineToCsv(tl, article)
    expect(csv).toContain('章节 ID')
    const table = parseTableText(csv)
    expect(detectTableKind(table.headers)).toBe('timeline')
    const groups = parseTimelineTable(table)
    expect(groups.length).toBe(1)
    const g = groups[0]
    // 主线行在前，分支行随后
    expect(g.segments.map((s) => s.event)).toEqual(['事件一', '事件二'])
    expect(g.segments[1].docIds).toEqual(['d2'])
    expect(g.branches.length).toBe(2)
    expect(g.branches[0]).toMatchObject({ title: 'IF线', forkIndex: 0 })
    expect(g.branches[0].segments[0].docIds).toEqual(['d1', 'd2'])
    // 分叉点已删除 → forkIndex null（导入后保留为无分叉分支）
    expect(g.branches[1]).toMatchObject({ title: '死线', forkIndex: null })
  })

  it('still parses legacy csv without id/branch columns', () => {
    const legacy = '时间,事件,描述,关联章节,关联人物\n一,事件一,,第一章,\n'
    const table = parseTableText(legacy)
    const groups = parseTimelineTable(table)
    expect(groups[0].segments[0]).toMatchObject({ event: '事件一', docs: ['第一章'], docIds: [] })
    expect(groups[0].branches).toEqual([])
  })
})
