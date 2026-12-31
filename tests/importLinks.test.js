// 跨文件导入关联复原：关系图 + 时间轴先后导入新文章（personRefs 的旧 id 必失效），
// 兜底路径按「图谱标题 + 人名」复原人物关联——前提是导入的图谱保留原标题（data-ws-title / 图谱标题列）
import { describe, it, expect, beforeEach } from 'vitest'
import { store, normalize } from '../src/renderer/store.js'

// 手工构造 parseRelationsSvg / parseTimelineSvg 的输出等价结构（标题往返由 svgRoundtrip/relationsCsv 测试覆盖）
describe('cross-file import restores person links', () => {
  beforeEach(() => {
    store.data = normalize(null)
  })

  it('restores links via graph title + person name fallback', () => {
    const relData = {
      title: '人物关系测试用',
      persons: [{ name: '女人', note: '', bio: '', x: 100, y: 100, factions: [] }],
      edges: []
    }
    const groups = [
      {
        title: '主线',
        segments: [
          {
            time: '',
            event: '事件一',
            desc: '',
            docs: [],
            docIds: [],
            // personRefs 指向导出原文的旧 id（导入到新文章必失效）；persons 为导出时的显示名
            personRefs: [{ relationsId: 'old-rel-id', personId: 'old-p-id' }],
            persons: ['人物关系测试用 · 女人']
          }
        ],
        branches: []
      }
    ]

    const dst = store.createArticle('新文章')
    // 先导入关系图（保留原标题），再导入时间轴
    const imported = store.importRelations(dst.id, relData, relData.title)
    expect(imported.title).toBe('人物关系测试用')
    const created = store.importTimeline(dst.id, groups)
    expect(created).toHaveLength(1)
    const links = created[0].segments[0].personLinks
    expect(links).toHaveLength(1)
    expect(links[0].relationsId).toBe(imported.id)
    expect(imported.persons.find((x) => x.id === links[0].personId)?.name).toBe('女人')
  })

  it('loses fallback links when the imported graph falls back to default title', () => {
    // 反向验证根因：标题未被携带（旧版导出）→ 导入图谱名为默认「人物关系」→ 显示名兜底匹配失败
    const relData = { title: '', persons: [{ name: '女人', note: '', bio: '', x: 1, y: 1, factions: [] }], edges: [] }
    const groups = [
      {
        title: '主线',
        segments: [
          {
            time: '',
            event: '事件一',
            desc: '',
            docs: [],
            docIds: [],
            personRefs: [{ relationsId: 'old-rel-id', personId: 'old-p-id' }],
            persons: ['人物关系测试用 · 女人']
          }
        ],
        branches: []
      }
    ]
    const dst = store.createArticle('新文章')
    const imported = store.importRelations(dst.id, relData, relData.title)
    expect(imported.title).toBe('人物关系')
    const created = store.importTimeline(dst.id, groups)
    expect(created[0].segments[0].personLinks).toHaveLength(0)
  })

  it('falls back to default title on empty / whitespace import titles', () => {
    const a = store.createArticle('文章')
    const child = store.importRelations(a.id, {
      persons: [{ name: '张三', note: '', bio: '', x: 1, y: 1, factions: [] }],
      edges: []
    })
    expect(child.title).toBe('人物关系')
    const child2 = store.importRelations(a.id, { persons: [], edges: [] }, '   ')
    expect(child2.title).toBe('人物关系')
  })

  it('creates new relations graphs with non-empty default title', () => {
    const a = store.createArticle('文章')
    const child = store.addChild(a.id, 'relations', '')
    expect(child.title).toBe('人物关系')
  })
})
