// normalize 迁移矩阵：空数据、v1 旧数据、悬空引用修剪、回收站条目归一化
import { describe, it, expect } from 'vitest'
import { normalize, DATA_VERSION, FACTION_COLORS } from '../src/renderer/store.js'

describe('normalize', () => {
  it('fills empty structure for null input', () => {
    const d = normalize(null)
    expect(Array.isArray(d.articles)).toBe(true)
    expect(Array.isArray(d.inspirations)).toBe(true)
    expect(Array.isArray(d.trash)).toBe(true)
    expect(d.dataVersion).toBe(DATA_VERSION)
  })

  it('migrates legacy v1 data (no dataVersion, old person factionId)', () => {
    const raw = {
      articles: [
        {
          id: 'a1',
          title: '旧文章',
          children: [{ id: 'c1', type: 'doc', title: '章节', content: '', rich: true }]
        }
      ],
      inspirations: [{ id: 'i1', title: '灵感', text: '内容' }]
    }
    const d = normalize(raw)
    expect(d.dataVersion).toBe(DATA_VERSION)
    // 旧格式的遗留字段（rich）保留即可，normalize 只保证可加载与结构完整
    expect(d.articles[0].children[0].content).toBe('')
    expect(d.articles[0].updatedAt).toBeTypeOf('number')
    expect(d.inspirations[0].createdAt).toBeTypeOf('number')
  })

  it('prunes dangling references', () => {
    const raw = {
      articles: [
        {
          id: 'a1',
          title: 't',
          children: [
            { id: 'doc1', type: 'doc', title: 'c', content: '' },
            {
              id: 'rel1',
              type: 'relations',
              title: 'r',
              persons: [{ id: 'p1', name: 'A', factionIds: ['f1', 'ghost-f'], factionId: 'f1' }],
              factions: [{ id: 'f1', name: 'F', color: FACTION_COLORS[0] }],
              edges: [
                { id: 'e1', from: 'p1', to: 'ghost-p', label: '' },
                { id: 'e2', from: 'p1', to: 'p1', label: '' }
              ]
            },
            {
              id: 'tl1',
              type: 'timeline',
              title: 'x',
              segments: [
                {
                  id: 's1',
                  docLinks: ['doc1', 'ghost-doc'],
                  personLinks: [
                    { relationsId: 'rel1', personId: 'p1' },
                    { relationsId: 'rel1', personId: 'ghost-p' },
                    { relationsId: 'ghost-rel', personId: null },
                    { relationsId: 'rel1', personId: null }
                  ]
                }
              ]
            }
          ]
        }
      ],
      trash: [{ kind: 'article', item: { title: 'del' } }, 'junk', null]
    }
    const d = normalize(raw)
    const rel = d.articles[0].children.find((c) => c.id === 'rel1')
    const tl = d.articles[0].children.find((c) => c.id === 'tl1')
    expect(rel.persons[0].factionIds).toEqual(['f1'])
    expect(rel.edges).toEqual([])
    expect(tl.segments[0].docLinks).toEqual(['doc1'])
    expect(tl.segments[0].personLinks).toEqual([
      { relationsId: 'rel1', personId: 'p1' },
      { relationsId: 'rel1', personId: null }
    ])
    // 回收站条目归一化：补 id / deletedAt，丢弃非法条目
    expect(d.trash.length).toBe(1)
    expect(d.trash[0].kind).toBe('article')
    expect(d.trash[0].id).toBeTypeOf('string')
    expect(d.trash[0].item.id).toBeTypeOf('string')
    expect(d.trash[0].deletedAt).toBeTypeOf('number')
  })
})
