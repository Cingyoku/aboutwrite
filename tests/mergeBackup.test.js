// 合并导入语义：同 id 覆盖、备份独有补入、备份外新增保留、章节级合并；导入预览明细
import { describe, it, expect, beforeEach } from 'vitest'
import { store, normalize, backupPreviewText } from '../src/renderer/store.js'

describe('mergeBackup + backupPreview', () => {
  beforeEach(() => {
    store.data = normalize({
      articles: [
        {
          id: 'a1',
          title: '同文',
          children: [
            { id: 'c1', type: 'doc', title: '章节一', content: '当前版本' },
            { id: 'cX', type: 'doc', title: '导出后新增章节', content: '' }
          ]
        },
        { id: 'a2', title: '备份外文章', children: [] }
      ],
      inspirations: [{ id: 'i1', title: '同灵感', content: '当前版本' }]
    })
  })

  it('overlaps by id, appends fresh items, keeps current-only children/articles', () => {
    const backup = {
      articles: [
        {
          id: 'a1',
          title: '同文',
          children: [{ id: 'c1', type: 'doc', title: '章节一', content: '备份版本' }]
        },
        { id: 'a3', title: '备份独有文章', children: [] }
      ],
      inspirations: [
        { id: 'i1', title: '同灵感', content: '备份版本' },
        { id: 'i2', title: '备份独有灵感', content: '' }
      ]
    }
    store.mergeBackup(backup)

    // 文章顺序：备份在前（覆盖 + 补入），当前独有在后
    expect(store.data.articles.map((a) => a.title)).toEqual(['同文', '备份独有文章', '备份外文章'])
    const a1 = store.data.articles[0]
    expect(a1.id).toBe('a1')
    // 同 id 章节以备份为准；当前独有的章节保留
    expect(a1.children.map((c) => c.title)).toEqual(['章节一', '导出后新增章节'])
    expect(a1.children[0].content).toBe('备份版本')
    // 灵感：覆盖 + 补入
    expect(store.data.inspirations.map((i) => i.title)).toEqual(['同灵感', '备份独有灵感'])
    expect(store.data.inspirations[0].content).toBe('备份版本')
  })

  it('backupPreview splits overlap and fresh correctly', () => {
    const pv = store.backupPreview({
      articles: [{ id: 'a1', title: '同文', children: [] }, { id: 'a9', title: '新文', children: [] }],
      inspirations: [{ id: 'i9', title: '新灵感', content: '' }]
    })
    expect(pv.articles.overlap).toEqual(['同文'])
    expect(pv.articles.fresh).toBe(1)
    expect(pv.inspirations.overlap).toEqual([])
    expect(pv.inspirations.fresh).toBe(1)

    const text = backupPreviewText(pv)
    expect(text).toContain('补入 1 项')
    expect(text).toContain('覆盖 1 项（同文）')
    expect(text).toContain('无同名覆盖')
  })
})

describe('backupConflicts + mergeBackup keepIds（同 id 时间轴 / 人物关系冲突）', () => {
  beforeEach(() => {
    store.data = normalize({
      articles: [
        {
          id: 'a1',
          title: '同文',
          children: [
            { id: 'r1', type: 'relations', title: '主线关系', persons: [], edges: [], factions: [] },
            { id: 't1', type: 'timeline', title: '主线时间轴', segments: [] },
            { id: 'c1', type: 'doc', title: '章节一', content: '当前版本' }
          ]
        }
      ],
      inspirations: []
    })
  })

  const conflictBackup = {
    articles: [
      {
        id: 'a1',
        title: '同文',
        children: [
          { id: 'r1', type: 'relations', title: '主线关系（备份版）', persons: [], edges: [], factions: [] },
          { id: 't1', type: 'timeline', title: '主线时间轴（备份版）', segments: [] },
          { id: 'r9', type: 'relations', title: '备份独有关系', persons: [], edges: [], factions: [] },
          { id: 'c1', type: 'doc', title: '章节一', content: '备份版本' }
        ]
      }
    ],
    inspirations: []
  }

  it('backupConflicts 仅报告同 id 的时间轴与人物关系', () => {
    const conflicts = store.backupConflicts(conflictBackup)
    expect(conflicts.map((c) => c.id).sort()).toEqual(['r1', 't1'])
    expect(conflicts.find((c) => c.id === 'r1').type).toBe('relations')
    expect(conflicts.find((c) => c.id === 't1').title).toBe('主线时间轴（备份版）')
  })

  it('不选保留时同 id 冲突项按备份覆盖（默认策略）', () => {
    store.mergeBackup(conflictBackup)
    const a1 = store.data.articles[0]
    expect(a1.children.find((c) => c.id === 'r1').title).toBe('主线关系（备份版）')
    expect(a1.children.find((c) => c.id === 't1').title).toBe('主线时间轴（备份版）')
    // 备份独有关系补入
    expect(a1.children.some((c) => c.id === 'r9')).toBe(true)
  })

  it('keepIds 中的冲突项保留现有版本，其余仍按备份合并', () => {
    store.mergeBackup(conflictBackup, new Set(['r1']))
    const a1 = store.data.articles[0]
    // r1 保留现有，t1 使用导入
    expect(a1.children.find((c) => c.id === 'r1').title).toBe('主线关系')
    expect(a1.children.find((c) => c.id === 't1').title).toBe('主线时间轴（备份版）')
    expect(a1.children.some((c) => c.id === 'r9')).toBe(true)
    // 章节同 id 覆盖策略不受影响
    expect(a1.children.find((c) => c.id === 'c1').content).toBe('备份版本')
  })

  it('keepIds 中不存在的 id 不影响合并', () => {
    store.mergeBackup(conflictBackup, new Set(['不存在的id']))
    const a1 = store.data.articles[0]
    expect(a1.children.find((c) => c.id === 'r1').title).toBe('主线关系（备份版）')
  })
})
