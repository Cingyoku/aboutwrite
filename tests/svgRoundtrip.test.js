// SVG 导出 / 导入往返测试（人物关系内外圈方案 + 时间轴）
// 需要 DOMParser 桩：MiniEl 模拟足够支撑 parseSvgDoc 使用的 querySelectorAll / textContent
class MiniEl {
  constructor(tag, attrs = {}, text = '') {
    this.tag = tag
    this.attrs = attrs
    this.children = []
    this.text = text
  }
  get tagName() {
    return this.tag
  }
  getAttribute(name) {
    return this.attrs[name] ?? null
  }
  querySelectorAll(sel) {
    const sels = sel.split(',').map((s) => s.trim())
    const match = (el) =>
      sels.some((s) => {
        const m = /^([\w:-]+)(\[([\w:-]+)\])?$/.exec(s)
        return m && el.tag === m[1] && (!m[3] || m[3] in el.attrs)
      })
    const out = []
    const walk = (el) => {
      for (const c of el.children) {
        if (match(c)) out.push(c)
        walk(c)
      }
    }
    walk(this)
    return out
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null
  }
  get textContent() {
    return this.text
  }
}

function decodeText(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function parseXml(src) {
  src = String(src).replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '')
  const root = new MiniEl('#root')
  const stack = [root]
  const tagRe = /<\/?([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))*)\s*(\/?)>|([^<]+)/g
  let m
  while ((m = tagRe.exec(src))) {
    if (m[1]) {
      const [full, tag, attrStr, selfClose] = m
      const attrs = {}
      if (attrStr) {
        for (const am of attrStr.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attrs[am[1]] = decodeText(am[2])
      }
      if (full.startsWith('</')) {
        stack.pop()
      } else {
        const el = new MiniEl(tag, attrs)
        stack[stack.length - 1].children.push(el)
        if (!selfClose) stack.push(el)
      }
    } else if (m[4]) {
      stack[stack.length - 1].text += decodeText(m[4])
    }
  }
  return root
}

globalThis.DOMParser = class {
  parseFromString(src) {
    return parseXml(src)
  }
}

import { describe, it, expect } from 'vitest'
import { buildRelationsSvg, parseRelationsSvg, buildTimelineSvg, parseTimelineSvg } from '../src/renderer/export.js'
import { FACTION_COLORS } from '../src/renderer/store.js'

const [C1, C2] = FACTION_COLORS

describe('relations svg roundtrip', () => {
  const rel = {
    persons: [
      { id: 'p1', name: '张三', note: '主角', bio: '出身寒微', x: 100, y: 100, factionIds: ['f1', 'f2'], factionId: 'f1' },
      { id: 'p2', name: '李四', note: '', bio: '', x: 200, y: 150, factionIds: ['f2'], factionId: 'f2' },
      { id: 'p3', name: '王五', note: '', bio: '', x: 300, y: 120, factionIds: [], factionId: null }
    ],
    factions: [
      { id: 'f1', name: 'A', desc: '', color: C1 },
      { id: 'f2', name: 'B', desc: '', color: C2 }
    ],
    edges: [{ id: 'e1', from: 'p1', to: 'p2', label: '师徒' }]
  }

  it('exports outer stroke + inner ring and restores factions/bio', () => {
    const svg = buildRelationsSvg(rel)
    expect(svg).not.toContain('r="4.5"')
    expect(svg).toContain('r="14"')
    expect(svg).toContain(`stroke="${C1}"`)

    const parsed = parseRelationsSvg(svg)
    expect(parsed.persons.length).toBe(3)
    const z = parsed.persons.find((p) => p.name === '张三')
    const l = parsed.persons.find((p) => p.name === '李四')
    const w = parsed.persons.find((p) => p.name === '王五')
    expect(JSON.stringify(z.factions)).toBe(JSON.stringify([C1, C2]))
    expect(JSON.stringify(l.factions)).toBe(JSON.stringify([C2]))
    expect(JSON.stringify(w.factions)).toBe(JSON.stringify([]))
    expect(z.bio).toBe('出身寒微')
    // title 只携带 bio 或 note 之一（bio 优先），既有设计
    expect(z.note).toBe('')
    expect(parsed.edges.length).toBe(1)
    expect(parsed.edges[0]).toMatchObject({ from: '张三', to: '李四', label: '师徒' })
  })

  it('carries graph title via data-ws-title and restores it', () => {
    const svg = buildRelationsSvg({ ...rel, title: '人物关系测试用' })
    expect(svg).toContain('data-ws-title="人物关系测试用"')
    expect(parseRelationsSvg(svg).title).toBe('人物关系测试用')
    // 标题含 XML 特殊字符经 escXml 属性转义往返
    const svgSp = buildRelationsSvg({ ...rel, title: 'A&B<C"' })
    expect(parseRelationsSvg(svgSp).title).toBe('A&B<C"')
    // 旧版导出（无 data-ws-title 属性）→ 空标题，导入方回落默认名
    const legacy = svg.replace(/ data-ws-title="[^"]*"/, '')
    expect(parseRelationsSvg(legacy).title).toBe('')
  })

  it('parses legacy dot format', () => {
    const oldSvg = `<svg xmlns="http://www.w3.org/2000/svg"><g><title>张三：备注</title><circle cx="100" cy="100" r="22" fill="#f8fafc" stroke="${C1}" stroke-width="1.6"></circle><circle cx="116" cy="84" r="4.5" fill="${C1}" stroke="#ffffff" stroke-width="1"></circle><text x="100" y="138" text-anchor="middle" font-size="13" fill="#1f2937">张三</text></g></svg>`
    const parsed = parseRelationsSvg(oldSvg)
    expect(parsed.persons.length).toBe(1)
    expect(JSON.stringify(parsed.persons[0].factions)).toBe(JSON.stringify([C1]))
    expect(parsed.persons[0].note).toBe('备注')
  })

  it('roundtrips dark lines with dashed stroke and data attrs', () => {
    const relDark = {
      ...rel,
      edges: [
        { id: 'e1', from: 'p1', to: 'p2', label: '师徒', isHidden: true, secretNote: '实为母子', revealRef: { tlId: 'tl1', segId: 's1' } },
        { id: 'e2', from: 'p2', to: 'p3', label: '同门', isHidden: false, secretNote: '', revealRef: null }
      ]
    }
    const svg = buildRelationsSvg(relDark)
    expect(svg).toContain('stroke-dasharray')
    expect(svg).toContain('data-ws-hidden')
    expect(svg).toContain('data-ws-secret')
    expect(svg).toContain('data-ws-reveal')
    const parsed = parseRelationsSvg(svg)
    expect(parsed.edges[0]).toMatchObject({ from: '张三', to: '李四', label: '师徒', hidden: true, secret: '实为母子' })
    expect(parsed.edges[0].revealRef).toEqual({ tlId: 'tl1', segId: 's1' })
    expect(parsed.edges[1].hidden).toBe(false)
    expect(parsed.darkMissing).toBe(0)
  })

  it('flags dashed paths without dark attrs as unreadable', () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg">` +
      `<g><circle cx="100" cy="100" r="22" fill="#f8fafc" stroke="#94a3b8"></circle><text x="100" y="138">张三</text></g>` +
      `<g><circle cx="200" cy="100" r="22" fill="#f8fafc" stroke="#94a3b8"></circle><text x="200" y="138">李四</text></g>` +
      `<path d="M 100 100 L 200 100" fill="none" stroke="#9ca3af" stroke-dasharray="6 5" stroke-width="1.6"></path>` +
      `<text transform="translate(150 95)">师徒</text></svg>`
    const parsed = parseRelationsSvg(svg)
    expect(parsed.edges.length).toBe(1)
    expect(parsed.edges[0].hidden).toBe(true)
    expect(parsed.darkMissing).toBe(1)
  })

  it('filters non-palette strokes', () => {
    const plainSvg = `<svg xmlns="http://www.w3.org/2000/svg"><g><title>路人</title><circle cx="50" cy="50" r="22" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.6"></circle><text x="50" y="88">路人</text></g></svg>`
    const parsed = parseRelationsSvg(plainSvg)
    expect(parsed.persons.length).toBe(1)
    expect(JSON.stringify(parsed.persons[0].factions)).toBe(JSON.stringify([]))
  })
})

describe('timeline svg roundtrip', () => {
  const doc1 = { id: 'd1', type: 'doc', title: '第一章', content: '' }
  const rel = { id: 'r1', type: 'relations', title: '主要人物关系', persons: [{ id: 'p1', name: '沈观澜' }] }
  const tl = {
    title: '主线时间轴',
    segments: [
      {
        time: '十年前 · 冬',
        event: '沈老侯爷战死北境',
        desc: '三镇失守之夜。',
        docLinks: ['d1'],
        personLinks: [
          { relationsId: 'r1', personId: 'p1' },
          { relationsId: 'r1', personId: null }
        ]
      },
      { time: '今冬', event: '初雪落长京', desc: '', docLinks: [], personLinks: [] }
    ]
  }
  const article = { children: [doc1, rel] }

  it('exports and restores segments with links', () => {
    const svg = buildTimelineSvg(tl, article)
    const groups = parseTimelineSvg(svg)
    expect(groups.length).toBe(1)
    const g = groups[0]
    expect(g.title).toBe('主线时间轴')
    expect(g.segments.length).toBe(2)
    const s1 = g.segments[0]
    expect(s1.time).toBe('十年前 · 冬')
    expect(s1.event).toBe('沈老侯爷战死北境')
    expect(s1.desc).toBe('三镇失守之夜。')
    expect(s1.docs).toEqual(['第一章'])
    expect(s1.persons).toEqual(['主要人物关系 · 沈观澜', '主要人物关系'])
    const s2 = g.segments[1]
    expect(s2.time).toBe('今冬')
    expect(s2.event).toBe('初雪落长京')
    expect(s2.docs).toEqual([])
    expect(s2.persons).toEqual([])
  })
})

describe('timeline svg branch roundtrip', () => {
  const doc1 = { id: 'd1', type: 'doc', title: '第一章', content: '' }
  const tl = {
    title: '主线时间轴',
    segments: [
      { id: 's1', time: '一', event: '事件一', desc: '', docLinks: ['d1'], personLinks: [] },
      { id: 's2', time: '二', event: '事件二', desc: '', docLinks: [], personLinks: [] }
    ],
    branches: [
      {
        id: 'b1',
        title: 'IF线',
        fromSegId: 's1',
        segments: [{ id: 'bs1', time: '', event: '分支事件', desc: '备选', docLinks: ['d1'], personLinks: [] }]
      }
    ]
  }
  const article = { children: [doc1] }

  it('embeds metadata and restores branches with fork position', () => {
    const svg = buildTimelineSvg(tl, article)
    expect(svg).toContain('<metadata>')
    const g = parseTimelineSvg(svg)[0]
    expect(g.title).toBe('主线时间轴')
    expect(g.segments[0].docIds).toEqual(['d1'])
    expect(g.segments[0].docs).toEqual(['第一章'])
    expect(g.branches.length).toBe(1)
    expect(g.branches[0]).toMatchObject({ title: 'IF线', forkIndex: 0 })
    expect(g.branches[0].segments[0]).toMatchObject({ event: '分支事件', desc: '备选' })
    expect(g.branches[0].segments[0].docIds).toEqual(['d1'])
  })

  it('exports a fork-deleted branch with forkIndex null', () => {
    const svg = buildTimelineSvg(
      { ...tl, branches: [{ id: 'b1', title: 'IF线', fromSegId: 'ghost', segments: [] }] },
      article
    )
    const g = parseTimelineSvg(svg)[0]
    expect(g.branches.length).toBe(1)
    expect(g.branches[0].forkIndex).toBeNull()
  })
})
