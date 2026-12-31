// 回收站行为：删除入站、恢复（文章 / 灵感 / 章节子项）、彻底删除、清空、保留期清理
import { describe, it, expect, beforeEach } from 'vitest'
import { store, normalize } from '../src/renderer/store.js'

describe('trash', () => {
  beforeEach(() => {
    store.data = normalize(null)
  })

  it('moves deleted items into trash', () => {
    const a = store.createArticle('要删的文章')
    store.deleteArticle(a.id)
    expect(store.data.articles.length).toBe(0)
    expect(store.data.trash.length).toBe(1)
    expect(store.data.trash[0].kind).toBe('article')
    expect(store.data.trash[0].item.title).toBe('要删的文章')
  })

  it('restores article and inspiration to front', () => {
    const a = store.createArticle('文章甲')
    store.deleteArticle(a.id)
    const r1 = store.restoreTrash(store.data.trash[0].id)
    expect(r1).toBeTruthy()
    expect(store.data.articles[0].title).toBe('文章甲')
    expect(store.data.trash.length).toBe(0)

    const insp = store.createInspiration('灵感乙')
    store.deleteInspiration(insp.id)
    store.restoreTrash(store.data.trash[0].id)
    expect(store.data.inspirations[0].title).toBe('灵感乙')
  })

  it('restores child only when its article still exists', () => {
    const a = store.createArticle('宿主文章')
    const child = store.addChild(a.id, 'doc', '章节一')
    store.removeChild(a.id, child.id)
    expect(store.data.trash[0].kind).toBe('child')
    expect(store.restoreTrash(store.data.trash[0].id)).toBeTruthy()
    expect(a.children.some((c) => c.id === child.id)).toBe(true)

    // 彻底删除宿主文章后再恢复子项 → 返回 null；trash[0] 是文章条目，需显式找 child 条目
    const a2 = store.createArticle('宿主二号')
    const child2 = store.addChild(a2.id, 'doc', '章节二')
    store.removeChild(a2.id, child2.id)
    store.deleteArticle(a2.id)
    const childEntry = store.data.trash.find((t) => t.kind === 'child')
    expect(store.restoreTrash(childEntry.id)).toBeNull()
  })

  it('restores child back to its original position', () => {
    const a = store.createArticle('宿主')
    store.addChild(a.id, 'doc', '一')
    store.addChild(a.id, 'timeline', '时间轴')
    const c3 = store.addChild(a.id, 'doc', '三')
    store.removeChild(a.id, c3.id)
    store.addChild(a.id, 'doc', '四') // 删除期间新增章节占位
    store.restoreTrash(store.data.trash.find((t) => t.kind === 'child').id)
    // 插回删除时的原序位 2：[一, 时间轴, 三, 四]
    expect(a.children.map((c) => c.title)).toEqual(['一', '时间轴', '三', '四'])
  })

  it('restores timeline and relations children to original position', () => {
    const a = store.createArticle('宿主')
    store.addChild(a.id, 'doc', '一')
    store.addChild(a.id, 'timeline', '时间轴')
    store.addChild(a.id, 'relations', '关系图')
    store.removeChild(a.id, a.children[2].id) // 关系图
    store.removeChild(a.id, a.children[1].id) // 时间轴
    // 回收站 LIFO：先恢复后删除的时间轴，再恢复关系图，各自回到原序位
    store.restoreTrash(store.data.trash.find((t) => t.item.title === '时间轴').id)
    store.restoreTrash(store.data.trash.find((t) => t.item.title === '关系图').id)
    expect(a.children.map((c) => c.title)).toEqual(['一', '时间轴', '关系图'])
  })

  it('clamps out-of-range originIndex and falls back to end for legacy entries', () => {
    const a = store.createArticle('宿主')
    store.addChild(a.id, 'doc', '一')
    const c2 = store.addChild(a.id, 'doc', '二')
    store.removeChild(a.id, c2.id)
    store.data.trash[0].originIndex = 99 // 删除期间数组大幅变短：越界钳到末尾
    store.restoreTrash(store.data.trash[0].id)
    expect(a.children.map((c) => c.title)).toEqual(['一', '二'])

    store.removeChild(a.id, a.children[0].id)
    delete store.data.trash[0].originIndex // 旧版回收站条目未记录序位
    store.restoreTrash(store.data.trash[0].id)
    expect(a.children.map((c) => c.title)).toEqual(['二', '一'])
  })

  it('deletes single entry and empties trash', () => {
    const a = store.createArticle('一号')
    store.deleteArticle(a.id)
    const a2 = store.createArticle('二号')
    store.deleteArticle(a2.id)
    expect(store.data.trash.length).toBe(2)
    store.deleteTrashEntry(store.data.trash[0].id)
    expect(store.data.trash.length).toBe(1)
    store.emptyTrash()
    expect(store.data.trash.length).toBe(0)
  })

  it('purgeTrash drops entries older than 30 days', () => {
    const a = store.createArticle('旧删除')
    store.deleteArticle(a.id)
    store.data.trash[0].deletedAt = Date.now() - 31 * 24 * 60 * 60 * 1000
    const b = store.createArticle('新删除')
    store.deleteArticle(b.id)
    store.purgeTrash()
    expect(store.data.trash.length).toBe(1)
    expect(store.data.trash[0].item.title).toBe('新删除')
  })

  it('caps trash at 200 entries', () => {
    for (let i = 0; i < 205; i++) store.moveToTrash('article', { id: 'x' + i, title: 't' + i })
    expect(store.data.trash.length).toBe(200)
    expect(store.data.trash[0].item.id).toBe('x204')
  })
})
