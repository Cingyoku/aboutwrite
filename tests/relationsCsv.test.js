// 人物关系 CSV 往返测试：暗线状态列（是/否）还原
import { describe, it, expect } from 'vitest'
import { relationsToCsv, parseTableText, detectTableKind, parseRelationsTable } from '../src/renderer/export.js'

describe('relations csv dark line roundtrip', () => {
  const rel = {
    persons: [
      { id: 'p1', name: '张三', note: '', bio: '', x: 100, y: 100, factionIds: [], factionId: null },
      { id: 'p2', name: '李四', note: '', bio: '', x: 200, y: 100, factionIds: [], factionId: null }
    ],
    factions: [],
    edges: [{ id: 'e1', from: 'p1', to: 'p2', label: '师徒', isHidden: true, secretNote: '实为母子', revealRef: null }]
  }

  it('exports dark column and restores hidden state', () => {
    const csv = relationsToCsv(rel)
    expect(csv).toContain('暗线')
    const table = parseTableText(csv)
    expect(detectTableKind(table.headers)).toBe('relations')
    const data = parseRelationsTable(table)
    expect(data.edges[0]).toMatchObject({ from: '张三', to: '李四', label: '师徒', hidden: true })
  })

  it('treats missing dark column as normal lines (legacy compat)', () => {
    const legacy =
      '人物名称,备注,人物小传,阵营,关系对象,关系描述,X 坐标,Y 坐标\n张三,,, ,李四,师徒,100,100\n'
    const data = parseRelationsTable(parseTableText(legacy))
    expect(data.persons[0]).toMatchObject({ name: '张三', x: 100, y: 100 })
    expect(data.edges[0]).toMatchObject({ from: '张三', to: '李四', label: '师徒', hidden: false })
  })

  it('exports and restores the graph title column', () => {
    const csv = relationsToCsv({ ...rel, title: '人物关系测试用' })
    expect(csv).toContain('图谱标题')
    expect(csv).toContain('人物关系测试用')
    const data = parseRelationsTable(parseTableText(csv))
    expect(data.title).toBe('人物关系测试用')
    // 无标题的图谱 → 列值回落默认名，往返后仍非空
    const csvDefault = relationsToCsv(rel)
    expect(parseRelationsTable(parseTableText(csvDefault)).title).toBe('人物关系')
    // 旧版 CSV（无「图谱标题」列）→ 空标题，导入方回落默认名
    const legacy =
      '人物名称,备注,人物小传,阵营,关系对象,关系描述,暗线,X 坐标,Y 坐标\n张三,,,,李四,师徒,是,100,100\n'
    expect(parseRelationsTable(parseTableText(legacy)).title).toBe('')
  })
})
