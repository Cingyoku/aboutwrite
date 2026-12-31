// 章节排序（目录拖拽）：moveDoc 按 children 数组位置重排章节，
// 不新增 order 字段；时间轴 / 人物关系子项的相对位置不受章节重排影响
import { describe, it, expect, beforeEach } from 'vitest'
import { store, normalize } from '../src/renderer/store.js'

describe('moveDoc (目录拖拽排序)', () => {
  beforeEach(() => {
    store.data = normalize(null)
  })

  const setup = () => {
    const a = store.createArticle('文章')
    for (const t of ['一', '二', '三']) store.addChild(a.id, 'doc', t)
    return { a, ids: a.children.map((c) => c.id) }
  }
  const titles = (a) => a.children.map((c) => c.title)

  it('moves a doc before / after another doc', () => {
    const { a, ids } = setup() // [一, 二, 三]
    store.moveDoc(a.id, ids[2], 1) // 三 → 第 1 个章节位（二 之前）
    expect(titles(a)).toEqual(['一', '三', '二'])

    store.moveDoc(a.id, ids[0], 3) // 一 → 第 3 个章节位（末尾，pos 超剩余数被钳到末尾）
    expect(titles(a)).toEqual(['三', '二', '一'])
  })

  it('moves a doc to the top (pos 0)', () => {
    const { a, ids } = setup()
    store.moveDoc(a.id, ids[2], 0)
    expect(titles(a)).toEqual(['三', '一', '二'])
  })

  it('reorders docs without moving timeline / relations children', () => {
    const a = store.createArticle('文章')
    store.addChild(a.id, 'doc', '一')
    store.addChild(a.id, 'timeline', '时间轴')
    store.addChild(a.id, 'doc', '二')
    store.addChild(a.id, 'relations', '关系图')
    // 二 移到章节首位：插到第一个章节之前，时间轴 / 关系图留在原相对位置
    store.moveDoc(a.id, a.children[2].id, 0)
    expect(titles(a)).toEqual(['二', '一', '时间轴', '关系图'])
    // 章节内顺序生效，非章节子项的先后关系不变
    expect(a.children.indexOf(a.children.find((c) => c.title === '时间轴'))).toBeLessThan(
      a.children.indexOf(a.children.find((c) => c.title === '关系图'))
    )
  })

  it('ignores non-doc ids and unknown articles', () => {
    const { a } = setup()
    const tl = store.addChild(a.id, 'timeline', '时间轴')
    store.moveDoc(a.id, tl.id, 0) // 非章节子项：不处理
    expect(titles(a)).toEqual(['一', '二', '三', '时间轴'])
    store.moveDoc('no-such-article', a.children[0].id, 0)
    expect(titles(a)).toEqual(['一', '二', '三', '时间轴'])
  })
})
