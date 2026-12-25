// 时间轴分支推演：normalize 补默认、createBranch 深拷贝隔离、分支定位的增删改排序与关联、
// 人物删除时主线与分支关联同步清理
import { describe, it, expect, beforeEach } from 'vitest'
import { normalize, store } from '../src/renderer/store.js'

function articleWithTimeline() {
  return {
    id: 'a1',
    title: 't',
    children: [
      {
        id: 'tl1',
        type: 'timeline',
        title: '主线',
        segments: [
          { id: 's1', time: '2024年', event: '江湖大乱' },
          { id: 's2', time: '2025年', event: '张三上山', personLinks: [{ relationsId: 'rel1', personId: 'p1' }] },
          { id: 's3', time: '2026年', event: '决战' }
        ]
      },
      {
        id: 'rel1',
        type: 'relations',
        title: '关系图',
        persons: [{ id: 'p1', name: '张三' }],
        factions: [],
        edges: []
      }
    ]
  }
}

describe('timeline branches', () => {
  beforeEach(() => {
    store.data = normalize({ articles: [articleWithTimeline()] })
  })

  it('normalize fills branches default and keeps existing branches', () => {
    const d = normalize(null)
    expect(d.articles).toEqual([])

    const raw = articleWithTimeline()
    raw.children[0].branches = [{ segments: [{ id: 'b1', event: 'IF线事件' }] }]
    const d2 = normalize({ articles: [raw] })
    const tl = d2.articles[0].children.find((c) => c.id === 'tl1')
    expect(Array.isArray(tl.branches)).toBe(true)
    expect(tl.branches[0].id).toBeTypeOf('string')
    expect(tl.branches[0].title).toBe('Branch')
    expect(tl.branches[0].fromSegId).toBe(null)
    expect(tl.branches[0].segments[0].docLinks).toEqual([])
  })

  it('createBranch deep-copies segments after fork point with no shared references', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    expect(b.title).toBe('Branch 1')
    expect(b.fromSegId).toBe('s1')
    // 不含分叉点本身，复制其后全部文段
    expect(b.segments.map((s) => s.event)).toEqual(['张三上山', '决战'])
    // 全新 id：与主线原 id 不同，且分支内互不重复
    expect(b.segments[0].id).toBeTypeOf('string')
    expect(b.segments[0].id).not.toBe('s2')
    expect(b.segments[1].id).not.toBe('s3')
    expect(b.segments[0].id).not.toBe(b.segments[1].id)
    // 主线数据不变
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    expect(tl.segments.length).toBe(3)
    // 关联对象独立：改分支 personLinks 不影响主线
    expect(b.segments[0].personLinks[0]).toEqual({ relationsId: 'rel1', personId: 'p1' })
    b.segments[0].personLinks[0].personId = 'pX'
    expect(tl.segments[1].personLinks[0].personId).toBe('p1')
  })

  it('branch-scoped update / move / links only affect the branch', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    store.updateSegment('a1', 'tl1', b.segments[0].id, { event: '张三没有上山' }, b.id)
    expect(b.segments[0].event).toBe('张三没有上山')
    expect(tl.segments[1].event).toBe('张三上山')

    store.moveSegment('a1', 'tl1', 1, 0, b.id)
    expect(b.segments.map((s) => s.event)).toEqual(['决战', '张三没有上山'])
    expect(tl.segments.map((s) => s.event)).toEqual(['江湖大乱', '张三上山', '决战'])

    store.addPersonLink('a1', 'tl1', b.segments[0].id, 'rel1', 'p1', b.id)
    expect(b.segments[0].personLinks.length).toBe(1)
    store.removePersonLink('a1', 'tl1', b.segments[0].id, 0, b.id)
    expect(b.segments[0].personLinks.length).toBe(0)

    store.addDocLink('a1', 'tl1', b.segments[0].id, 'doc9', b.id)
    expect(b.segments[0].docLinks).toEqual(['doc9'])
    store.removeDocLink('a1', 'tl1', b.segments[0].id, 0, b.id)
    expect(b.segments[0].docLinks).toEqual([])
    // 主线 personLinks 未被分支操作波及
    expect(tl.segments[1].personLinks.length).toBe(1)
  })

  it('removeBranch deletes only that branch', () => {
    const b1 = store.createBranch('a1', 'tl1', 's1')
    const b2 = store.createBranch('a1', 'tl1', 's2')
    expect(b2.title).toBe('Branch 2')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    store.removeBranch('a1', 'tl1', b1.id)
    expect(tl.branches.length).toBe(1)
    expect(tl.branches[0].id).toBe(b2.id)
  })

  it('normalize prunes dangling doc/person links inside branch segments too', () => {
    const raw = articleWithTimeline()
    raw.children[0].branches = [
      {
        id: 'b1',
        title: 'Branch 1',
        fromSegId: 's1',
        segments: [
          {
            id: 'bs1',
            event: 'IF线',
            docLinks: ['ghostDoc'],
            personLinks: [
              { relationsId: 'rel1', personId: 'ghostP' },
              { relationsId: 'ghostRel', personId: 'p1' },
              { relationsId: 'rel1', personId: 'p1' }
            ]
          }
        ]
      }
    ]
    const d = normalize({ articles: [raw] })
    const tl = d.articles[0].children.find((c) => c.id === 'tl1')
    const seg = tl.branches[0].segments[0]
    expect(seg.docLinks).toEqual([])
    expect(seg.personLinks).toEqual([{ relationsId: 'rel1', personId: 'p1' }])
  })

  it('removing a person cleans links in both mainline and branches', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    store.addPersonLink('a1', 'tl1', b.segments[1].id, 'rel1', 'p1', b.id)
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    expect(tl.segments[1].personLinks.length).toBe(1)
    expect(b.segments[0].personLinks.length).toBe(1)
    store.removePerson('a1', 'rel1', 'p1')
    expect(tl.segments[1].personLinks.length).toBe(0)
    expect(b.segments[0].personLinks.length).toBe(0)
  })

  it('moveSegmentToMain moves a branch segment into mainline (default after fork)', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    const segId = b.segments[0].id
    expect(store.moveSegmentToMain('a1', 'tl1', b.id, segId)).toBe(true)
    // 默认插到分叉点（s1，索引 0）之后；分支少一条
    expect(tl.segments.map((s) => s.id)).toEqual(['s1', segId, 's2', 's3'])
    expect(b.segments.map((s) => s.event)).toEqual(['决战'])
  })

  it('mergeBranchToMain appends the whole branch after fork and keeps the emptied branch', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    expect(store.mergeBranchToMain('a1', 'tl1', b.id)).toBe(true)
    // 按分支内原顺序插到分叉点（s1）之后
    expect(tl.segments.map((s) => s.event)).toEqual(['江湖大乱', '张三上山', '决战', '张三上山', '决战'])
    // 分支保留为空（灰态），可一键删除
    expect(tl.branches.length).toBe(1)
    expect(b.segments.length).toBe(0)
  })

  it('merge/move are blocked when the fork point no longer exists', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    tl.segments = tl.segments.filter((s) => s.id !== 's1')
    expect(store.moveSegmentToMain('a1', 'tl1', b.id, b.segments[0].id, 0)).toBe(false)
    expect(store.mergeBranchToMain('a1', 'tl1', b.id)).toBe(false)
    // 数据不变：分支内容未动，主线未插入
    expect(b.segments.length).toBe(2)
  })

  it('undoLastTimelineMove restores the pre-merge state', () => {
    const b = store.createBranch('a1', 'tl1', 's1')
    const tl = store.data.articles[0].children.find((c) => c.id === 'tl1')
    expect(store.mergeBranchToMain('a1', 'tl1', b.id)).toBe(true)
    expect(tl.segments.length).toBe(5)
    expect(store.undoLastTimelineMove()).toEqual({ articleId: 'a1', timelineId: 'tl1' })
    expect(tl.segments.map((s) => s.id)).toEqual(['s1', 's2', 's3'])
    // 撤销整体替换数组，需重新从 tl 取分支引用
    const b2 = tl.branches.find((x) => x.id === b.id)
    expect(b2.segments.map((s) => s.event)).toEqual(['张三上山', '决战'])
  })
})
