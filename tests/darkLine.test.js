// 暗线管理：边字段规范化（旧数据补默认值 / revealRef 结构校验）+ updateEdge patch 合并
import { describe, it, expect, beforeEach } from 'vitest'
import { normalize, store } from '../src/renderer/store.js'

function articleWithEdge(edgePatch = {}) {
  return {
    id: 'a1',
    title: 't',
    children: [
      {
        id: 'rel1',
        type: 'relations',
        title: 'r',
        persons: [
          { id: 'p1', name: '张三' },
          { id: 'p2', name: '李四' }
        ],
        factions: [],
        edges: [{ id: 'e1', from: 'p1', to: 'p2', label: '旧友', ...edgePatch }]
      },
      {
        id: 'tl1',
        type: 'timeline',
        title: '主线',
        segments: [{ id: 's1', time: '2024年', event: '江湖大乱' }]
      }
    ]
  }
}

describe('edge dark-line fields', () => {
  beforeEach(() => {
    store.data = normalize(null)
  })

  it('normalize fills defaults for legacy edges', () => {
    const d = normalize({ articles: [articleWithEdge()] })
    const rel = d.articles[0].children.find((c) => c.id === 'rel1')
    expect(rel.edges[0].isHidden).toBe(false)
    expect(rel.edges[0].secretNote).toBe('')
    expect(rel.edges[0].revealRef).toBe(null)
  })

  it('normalize keeps structurally valid revealRef and nulls malformed ones', () => {
    const d1 = normalize({ articles: [articleWithEdge({ revealRef: { tlId: 'tl1', segId: 's1' } })] })
    const rel1 = d1.articles[0].children.find((c) => c.id === 'rel1')
    expect(rel1.edges[0].revealRef).toEqual({ tlId: 'tl1', segId: 's1' })

    const d2 = normalize({ articles: [articleWithEdge({ revealRef: 'junk' })] })
    const rel2 = d2.articles[0].children.find((c) => c.id === 'rel1')
    expect(rel2.edges[0].revealRef).toBe(null)

    const d3 = normalize({ articles: [articleWithEdge({ revealRef: { tlId: 123, segId: null } })] })
    const rel3 = d3.articles[0].children.find((c) => c.id === 'rel1')
    expect(rel3.edges[0].revealRef).toBe(null)
  })

  it('updateEdge merges whitelisted patch fields and schedules save', () => {
    store.data = normalize({ articles: [articleWithEdge()] })
    const e = store.data.articles[0].children.find((c) => c.id === 'rel1').edges[0]
    store.updateEdge('a1', 'rel1', 'e1', { label: '仇敌', isHidden: true, secretNote: '张三是卧底' })
    expect(e.label).toBe('仇敌')
    expect(e.isHidden).toBe(true)
    expect(e.secretNote).toBe('张三是卧底')
    store.updateEdge('a1', 'rel1', 'e1', { isHidden: false, revealRef: { tlId: 'tl1', segId: 's1' } })
    expect(e.isHidden).toBe(false)
    expect(e.revealRef).toEqual({ tlId: 'tl1', segId: 's1' })
    store.updateEdge('a1', 'rel1', 'e1', { revealRef: null })
    expect(e.revealRef).toBe(null)
  })

  it('updateEdge ignores non-whitelisted keys and no-ops on missing edge', () => {
    store.data = normalize({ articles: [articleWithEdge()] })
    const e = store.data.articles[0].children.find((c) => c.id === 'rel1').edges[0]
    store.updateEdge('a1', 'rel1', 'e1', { from: 'p2', isHidden: 'yes' })
    expect(e.from).toBe('p1')
    expect(e.isHidden).toBe(false)
    expect(store.updateEdge('a1', 'rel1', 'ghost', { label: 'x' })).toBeUndefined()
  })
})
