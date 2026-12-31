import { FACTION_COLORS, decodeEntities } from './store.js'

export function htmlToPlain(html) {
  const stripped = String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
  return decodeEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// 将编辑器 HTML 解析为段落列表，每段由带粗体 / 斜体状态的文本片段组成，
// 导出 RTF / MD / PNG / PDF 时据此还原章节文本框中设置的格式
export function htmlToRuns(html) {
  const src = String(html || '')
  const paras = []
  let cur = []
  let bold = false
  let italic = false
  let buf = ''
  const flush = () => {
    if (buf) {
      cur.push({ text: buf, bold, italic })
      buf = ''
    }
  }
  const endPara = () => {
    flush()
    paras.push(cur)
    cur = []
  }
  const re = /<[^>]+>|[^<]+/g
  let m
  while ((m = re.exec(src))) {
    const tok = m[0]
    if (tok.startsWith('<')) {
      const t = tok.toLowerCase()
      if (/^<\/(p|div|h[1-6]|li|blockquote)/.test(t)) {
        endPara()
      } else if (/^<(p|div|h[1-6]|li|blockquote)(\s|>)/.test(t)) {
        flush()
        if (cur.length) endPara()
      } else if (/^<br/.test(t)) {
        flush()
        cur.push({ text: '\n', bold, italic })
      } else if (/^<(b|strong)(\s|>)/.test(t)) {
        flush()
        bold = true
      } else if (/^<\/(b|strong)/.test(t)) {
        flush()
        bold = false
      } else if (/^<(i|em)(\s|>)/.test(t)) {
        flush()
        italic = true
      } else if (/^<\/(i|em)/.test(t)) {
        flush()
        italic = false
      }
    } else {
      buf += decodeEntities(tok)
    }
  }
  endPara()
  while (paras.length && !paras[paras.length - 1].some((r) => r.text.trim())) paras.pop()
  return paras
}

// 片段 → RTF：粗体 \b..\b0、斜体 \i..\i0，换行 \line
function runsToRtf(runs) {
  let out = ''
  for (const r of runs) {
    let seg = Array.from(r.text)
      .map((ch) => (ch === '\n' ? '\\line ' : escapeRtfChar(ch.codePointAt(0))))
      .join('')
    if (r.bold) seg = `\\b ${seg}\\b0 `
    if (r.italic) seg = `\\i ${seg}\\i0 `
    out += seg
  }
  return out
}

// 片段 → Markdown：**粗体**、*斜体*
function runsToMd(runs) {
  const parts = []
  for (const r of runs) {
    String(r.text)
      .split('\n')
      .forEach((seg, i) => {
        if (i > 0) parts.push('\n')
        if (!seg) return
        let s = seg
        if (r.bold) s = `**${s}**`
        if (r.italic) s = `*${s}*`
        parts.push(s)
      })
  }
  return parts.join('')
}

function ptOf(fontSize) {
  return Math.max(9, Math.round(fontSize * 0.75))
}

function buildMarkdown(docs) {
  return docs
    .map((d) => {
      const paras = htmlToRuns(d.content)
      const body = paras.map((runs) => runsToMd(runs).replace(/\n/g, '  \n')).join('\n\n')
      return `# ${d.title}\n\n${body}`
    })
    .join('\n\n---\n\n')
}

function escapeRtfChar(cp) {
  if (cp === 0x5c) return '\\\\'
  if (cp === 0x7b) return '\\{'
  if (cp === 0x7d) return '\\}'
  if (cp === 0x0a) return '\\par\n'
  if (cp < 0x80) return String.fromCharCode(cp)
  if (cp > 0xffff) {
    const h = Math.floor((cp - 0x10000) / 0x400) + 0xd800
    const l = ((cp - 0x10000) % 0x400) + 0xdc00
    return `\\u${h - 0x10000}?\\u${l - 0x10000}?`
  }
  const signed = (cp << 16) >> 16
  return `\\u${signed}?`
}

function rtfText(s) {
  return Array.from(s || '')
    .map((ch) => escapeRtfChar(ch.codePointAt(0)))
    .join('')
}

function rtfTable(headers, rows, fontSize) {
  const cols = headers.length
  const total = 9360
  const w = Math.floor(total / cols)
  const bounds = []
  for (let i = 1; i <= cols; i++) {
    bounds.push(
      `\\clbrdrt\\brdrs\\brdrw10 \\clbrdrl\\brdrs\\brdrw10 \\clbrdrb\\brdrs\\brdrw10 \\clbrdrr\\brdrs\\brdrw10 \\cellx${w * i}`
    )
  }
  const rowDef = `\\trowd\\trgaph108\\trleft0 ${bounds.join(' ')}`
  const out = []
  let head = rowDef
  for (const h of headers) head += `\\intbl\\b ${rtfText(h)}\\cell\\b0`
  out.push(head + '\\row')
  for (const r of rows) {
    let line = rowDef
    for (let i = 0; i < cols; i++) line += `\\intbl ${rtfText(String(r[i] ?? ''))}\\cell`
    out.push(line + '\\row')
  }
  out.push('\\pard\\sa120')
  return out
}

function buildRtf(title, sections, fontSize, pageBreaks) {
  const fs = ptOf(fontSize) * 2
  const out = []
  out.push(`{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fcharset134 SimSun;}}`) // nosemgrep: missing-template-string-indicator
  out.push(`\\viewkind4\\uc1\\pard\\sa120\\b\\fs${fs + 8} ${rtfText(title || '未命名')}\\par\\b0\\fs${fs}`)
  sections.forEach((sec, si) => {
    if (pageBreaks && si > 0) out.push('\\page')
    out.push(`\\pard\\sa120\\b\\fs${fs + 4} ${rtfText(sec.heading || '')}\\par\\b0\\fs${fs}`)
    if (sec.lines) {
      for (const line of sec.lines) {
        out.push(`\\pard\\sa80 ${rtfText(line)}\\par`)
      }
    }
    if (sec.paras) {
      for (const runs of sec.paras) {
        out.push(`\\pard\\sa80 ${runsToRtf(runs)}\\par`)
      }
    }
    if (sec.tables) {
      for (const t of sec.tables) out.push(...rtfTable(t.headers, t.rows, fontSize))
    }
  })
  out.push('}')
  return out.join('\n')
}

async function buildPng(docs, docFormat) {
  const fontSize = docFormat?.fontSize || 16
  const W = 1000
  const PAD = 48
  const LH = 1.85
  const probe = document.createElement('canvas').getContext('2d')

  function wrap(text, font, maxW) {
    probe.font = font
    const out = []
    for (const raw of String(text).split('\n')) {
      if (!raw) {
        out.push('')
        continue
      }
      let line = ''
      for (const ch of raw) {
        if (probe.measureText(line + ch).width > maxW) {
          out.push(line)
          line = ch
        } else {
          line += ch
        }
      }
      out.push(line)
    }
    return out
  }

  const bodyFont = `${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`
  const titleFont = `bold ${Math.round(fontSize * 1.25)}px "Microsoft YaHei", "Segoe UI", sans-serif`
  const maxW = W - PAD * 2

  const blocks = []
  for (const d of docs) {
    blocks.push({ text: d.title || '（未命名章节）', font: titleFont, color: '#1d4ed8', gapBefore: blocks.length ? 26 : 0 })
    const paras = htmlToRuns(d.content)
    if (!paras.length) paras.push([{ text: '（空）', bold: false, italic: false }])
    for (const runs of paras) {
      // 按片段字体逐字换行，生成「一行 = 多个同格式片段」的布局
      const lines = []
      let line = []
      let xw = 0
      const pushLine = () => {
        lines.push(line)
        line = []
        xw = 0
      }
      for (const r of runs) {
        const font = `${r.bold ? 'bold ' : ''}${r.italic ? 'italic ' : ''}${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`
        for (const ch of r.text) {
          if (ch === '\n') {
            pushLine()
            continue
          }
          probe.font = font
          const w = probe.measureText(ch).width
          if (xw + w > maxW && line.length) pushLine()
          const last = line[line.length - 1]
          if (last && last.font === font) {
            last.text += ch
            last.w += w
          } else {
            line.push({ text: ch, font, w })
          }
          xw += w
        }
      }
      if (line.length) pushLine()
      if (!lines.length) lines.push([])
      for (const segs of lines) blocks.push({ segs, color: '#1f2937', gapBefore: 0 })
    }
  }

  const bodyLh = Math.round(fontSize * LH)
  const titleLh = Math.round(fontSize * 1.25 * 1.6)
  let y = PAD + 24
  for (const b of blocks) {
    y += b.gapBefore
    const lh = b.font === titleFont ? titleLh : bodyLh
    b.lh = lh
    y += lh
  }
  const H = y + PAD
  if (H > 16000) throw new Error('内容过长，PNG 导出仅支持约 16000px 高度以内的内容')

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  let cy = PAD + 24
  for (const b of blocks) {
    cy += b.gapBefore
    if (b.segs) {
      let cx = PAD
      for (const s of b.segs) {
        ctx.font = s.font
        ctx.fillStyle = b.color
        ctx.textBaseline = 'top'
        ctx.fillText(s.text, cx, cy)
        cx += s.w
      }
    } else if (b.text) {
      ctx.font = b.font
      ctx.fillStyle = b.color
      ctx.textBaseline = 'top'
      ctx.fillText(b.text, PAD, cy)
    }
    cy += b.lh
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG 生成失败'))), 'image/png')
  })
}

function chaptersToSections(docs, prefixTitle) {
  return docs.map((d) => {
    const paras = htmlToRuns(d.content)
    return {
      heading: (prefixTitle ? prefixTitle : '') + (d.title || '（未命名章节）'),
      paras: paras.length ? paras : [[{ text: '（空）', bold: false, italic: false }]]
    }
  })
}

// 人物关系表格：RTF 与 CSV 共用同一结构，保证两种格式内容一致；
// CSV 额外携带「图谱标题」列（withGraphTitle）供导入还原图谱名，RTF 分节标题已含图谱名不重复；
// 附带人物画布坐标（X/Y 坐标列），导入时可还原人物在关系图中的原有位置；
// 「暗线」列标明关系线开关状态（是/否），导入时恢复暗线设定
function relationsRows(rel, withGraphTitle = false) {
  const factionNamesOf = (p) =>
    (p.factionIds || (p.factionId ? [p.factionId] : []))
      .map((id) => (rel.factions || []).find((f) => f.id === id)?.name)
      .filter(Boolean)
      .join('/')
  const nameOf = (id) => (rel.persons || []).find((p) => p.id === id)?.name || '（未命名）'
  const graphTitle = rel.title || '人物关系'
  const headers = [
    ...(withGraphTitle ? ['图谱标题'] : []),
    '人物名称',
    '备注',
    '人物小传',
    '阵营',
    '关系对象',
    '关系描述',
    '暗线',
    'X 坐标',
    'Y 坐标'
  ]
  const rows = []
  for (const p of rel.persons || []) {
    rows.push([
      ...(withGraphTitle ? [graphTitle] : []),
      p.name || '（未命名）',
      p.note || '',
      p.bio || '',
      factionNamesOf(p),
      '',
      '',
      '',
      typeof p.x === 'number' ? String(Math.round(p.x)) : '',
      typeof p.y === 'number' ? String(Math.round(p.y)) : ''
    ])
  }
  for (const e of rel.edges || []) {
    rows.push([
      ...(withGraphTitle ? [graphTitle] : []),
      nameOf(e.from),
      '',
      '',
      '',
      nameOf(e.to),
      e.label || '',
      e.isHidden ? '是' : '否',
      '',
      ''
    ])
  }
  return { headers, rows }
}

function relationTables(rel) {
  const { headers, rows } = relationsRows(rel)
  return [{ headers, rows }]
}

function timelineTable(tl, article) {
  const docTitle = (id) => article.children.find((c) => c.id === id)?.title || '（已删除）'
  const personDesc = (l) => {
    const rel = article.children.find((c) => c.id === l.relationsId)
    if (!rel) return '（已删除）'
    if (!l.personId) return rel.title
    const p = rel.persons.find((x) => x.id === l.personId)
    return `${rel.title} · ${p ? p.name || '（未命名）' : '（已删除人物）'}`
  }
  return {
    headers: ['序号', '时间', '事件', '描述', '关联章节', '关联人物'],
    rows: (tl.segments || []).map((s, i) => [
      String(i + 1),
      s.time || '（无时间）',
      s.event,
      s.desc || '',
      s.docLinks?.length ? s.docLinks.map(docTitle).join('、') : '',
      s.personLinks?.length ? s.personLinks.map(personDesc).join('、') : ''
    ])
  }
}

export function buildArticleRtf(article, parts = { chapters: true, relations: true, timeline: true }) {
  const sections = []
  if (article.content && htmlToPlain(article.content)) {
    sections.push({ heading: '大纲', lines: htmlToPlain(article.content).split('\n') })
  }
  const docs = article.children.filter((c) => c.type === 'doc')
  if (parts.chapters && docs.length) {
    sections.push(...chaptersToSections(docs, '章节：'))
  }
  const rels = article.children.filter((c) => c.type === 'relations')
  if (parts.relations) {
    for (const r of rels) sections.push({ heading: `人物关系：${r.title}`, tables: relationTables(r) })
  }
  const tls = article.children.filter((c) => c.type === 'timeline')
  if (parts.timeline) {
    for (const t of tls) sections.push({ heading: `时间轴：${t.title}`, tables: [timelineTable(t, article)] })
  }
  if (!sections.length) throw new Error('文章下没有可导出的内容')
  return buildRtf(article.title || '未命名文章', sections, article.docFormat?.fontSize || 16, true)
}

export async function exportArticle(article, parts) {
  const rtf = buildArticleRtf(article, parts)
  const name = (article.title || '文章').replace(/[\\/:*?"<>|]/g, '_')
  return saveFile(`${name}-全书.rtf`, rtf, 'application/rtf')
}

export function buildInspirationRtf(insp) {
  const plain = htmlToPlain(insp.content) || '（空）'
  return buildRtf(insp.title || '未命名灵感', [{ heading: '', lines: plain.split('\n') }], 16, false)
}

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const SVG_R = 22

const SVG_STEP = 18
const SVG_LABEL_GAP = 11

function svgLineTrim(off, dist) {
  const o2 = off * off
  return o2 >= dist * dist ? 0 : Math.sqrt(dist * dist - o2)
}

function svgEdgeGeometry(fromPos, toPos, off) {
  // 统一按规范方向（id 较小端 -> 较大端）计算几何，保证同一对人物的多条线在共享坐标系中等距偏移；
  // 反向关系线若各自计算，垂直向量会翻转导致偏移落在同一侧而完全重叠
  const forward = String(fromPos.id) <= String(toPos.id)
  const tail = forward ? fromPos : toPos
  const head = forward ? toPos : fromPos
  const dx = head.x - tail.x
  const dy = head.y - tail.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const px = -uy
  const py = ux
  const tA = svgLineTrim(off, SVG_R + 3)
  const tB = svgLineTrim(off, SVG_R + 7)
  const near = { x: tail.x + ux * tA + px * off, y: tail.y + uy * tA + py * off }
  const far = { x: head.x - ux * tB + px * off, y: head.y - uy * tB + py * off }
  const a = forward ? near : far
  const b = forward ? far : near
  const mid = { x: (near.x + far.x) / 2, y: (near.y + far.y) / 2 }
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI
  if (ang > 90) ang -= 180
  if (ang < -90) ang += 180
  const rad = (ang * Math.PI) / 180
  const out = dx >= 0 ? -1 : 1
  const side = off * out >= 0 ? 1 : -1
  const label = {
    x: mid.x + Math.sin(rad) * SVG_LABEL_GAP * side,
    y: mid.y - Math.cos(rad) * SVG_LABEL_GAP * side
  }
  return { a, b, mid, label, ang }
}

export function buildRelationsSvg(rel) {
  const persons = rel.persons || []
  const posOf = (id) => {
    const p = persons.find((x) => x.id === id)
    return p ? { id: p.id, x: p.x, y: p.y } : { id, x: 0, y: 0 }
  }
  const groups = new Map()
  for (const e of rel.edges || []) {
    const key = [e.from, e.to].sort().join('|')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(e)
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const grow = (x0, y0, x1, y1) => {
    minX = Math.min(minX, x0, x1)
    minY = Math.min(minY, y0, y1)
    maxX = Math.max(maxX, x0, x1)
    maxY = Math.max(maxY, y0, y1)
  }

  const edgeSvg = []
  for (const ids of groups.values()) {
    ids.forEach((e, i) => {
      const off = ids.length > 1 ? (i - (ids.length - 1) / 2) * SVG_STEP : 0
      const { a, b, label, ang } = svgEdgeGeometry(posOf(e.from), posOf(e.to), off)
      // 暗线：灰色虚线（与画布呈现一致），并挂 data-* 属性携带 isHidden / secretNote / revealRef，
      // 导入时据此完整复原；旧版导出（无属性）回退为普通实线
      const hidden = !!e.isHidden
      const darkAttrs = hidden
        ? ` stroke="#9ca3af" stroke-dasharray="6 5" opacity="0.55" data-ws-hidden="1"` +
          (e.secretNote ? ` data-ws-secret="${escXml(e.secretNote)}"` : '') +
          (e.revealRef?.tlId && e.revealRef?.segId
            ? ` data-ws-reveal="${escXml(e.revealRef.tlId + '|' + e.revealRef.segId)}"`
            : '')
        : ''
      edgeSvg.push(
        `<path d="M ${a.x} ${a.y} L ${b.x} ${b.y}" fill="none"${darkAttrs || ' stroke="#94a3b8"'} stroke-width="1.6" marker-end="url(#arrow)"></path>` // nosemgrep: html-in-template-string
      )
      if (e.label) {
        edgeSvg.push(
          `<text transform="translate(${label.x} ${label.y}) rotate(${ang})" text-anchor="middle" dominant-baseline="central" font-size="12" fill="${hidden ? '#9ca3af' : '#1f2937'}" stroke="#ffffff" stroke-width="4" paint-order="stroke">${escXml(e.label)}</text>` // nosemgrep: html-in-template-string
        )
        const halfW = e.label.length * 6 + 6
        grow(label.x - halfW, label.y - 9, label.x + halfW, label.y + 9)
      } else {
        grow(a.x, a.y, b.x, b.y)
      }
    })
  }

  const nodeSvg = persons.map((p) => {
    // 第一阵营 = 节点外圈描边，第二阵营 = 内圈环
    const fs = (p.factionIds || (p.factionId ? [p.factionId] : []))
      .map((id) => (rel.factions || []).find((f) => f.id === id))
      .filter(Boolean)
    const stroke = fs[0] ? fs[0].color : '#94a3b8'
    const ring = fs[1]
      ? `<circle cx="${p.x}" cy="${p.y}" r="14" fill="none" stroke="${fs[1].color}" stroke-width="2"></circle>` // nosemgrep: html-in-template-string
      : ''
    const tip = escXml((p.name || '未命名') + (p.bio ? '\n' + p.bio : p.note ? '：' + p.note : ''))
    const name = p.name || '（未命名）'
    const halfW = Math.max(SVG_R + 2, (name.length * 13) / 2)
    grow(p.x - halfW, p.y - SVG_R - 2, p.x + halfW, p.y + 38 + 14)
    return `<g><title>${tip}</title><circle cx="${p.x}" cy="${p.y}" r="${SVG_R}" fill="#f8fafc" stroke="${stroke}" stroke-width="1.6"></circle>${ring}<text x="${p.x}" y="${p.y + 38}" text-anchor="middle" font-size="13" fill="#1f2937" stroke="#ffffff" stroke-width="4" paint-order="stroke">${escXml(name)}</text></g>` // nosemgrep: html-in-template-string
  })

  if (!persons.length) {
    minX = 0
    minY = 0
    maxX = 600
    maxY = 400
  }

  const PAD = 26
  const TITLE_H = 32
  let x0 = minX - PAD
  let y0 = minY - PAD - TITLE_H
  let x1 = maxX + PAD
  let y1 = maxY + PAD
  if (x1 - x0 < 600) {
    const cx = (x0 + x1) / 2
    x0 = cx - 300
    x1 = cx + 300
  }
  if (y1 - y0 < 400) {
    const cy = (y0 + y1) / 2
    y0 = cy - 200
    y1 = cy + 200
  }
  const W = Math.round(x1 - x0)
  const H = Math.round(y1 - y0)

  return [
    // 图谱标题随根节点 data-ws-title 携带：导入还原图谱名，避免一律回落默认名
    //（时间轴导入的人物兜底匹配依赖图谱原标题）
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${W} ${H}" width="${W}" height="${H}" data-ws-title="${escXml(rel.title || '人物关系')}">`, // nosemgrep: html-in-template-string
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#94a3b8"></path></marker></defs>`,
    `<rect x="${x0}" y="${y0}" width="${W}" height="${H}" fill="#ffffff"></rect>`, // nosemgrep: html-in-template-string
    `<text x="${x1 - 12}" y="${y0 + 22}" text-anchor="end" font-size="13" font-weight="bold" fill="#1f2937">${escXml(rel.title || '人物关系')}</text>`, // nosemgrep: html-in-template-string
    ...edgeSvg,
    ...nodeSvg,
    `</svg>`
  ].join('\n')
}

// 时间轴文段元数据：章节关联同时携带 ID 与显示名（导入优先按 ID 复原，名称兜底）
function timelineSegMeta(s, article) {
  const docTitle = (id) => article?.children.find((c) => c.id === id)?.title || '（已删除）'
  const personDesc = (l) => {
    const rel = article?.children.find((c) => c.id === l.relationsId)
    if (!rel) return '（已删除）'
    if (!l.personId) return rel.title
    const p = rel.persons.find((x) => x.id === l.personId)
    return `${rel.title} · ${p ? p.name || '（未命名）' : '（已删除人物）'}`
  }
  return {
    time: s.time || '',
    event: s.event || '',
    desc: s.desc || '',
    descHidden: !!s.descHidden,
    docLinks: (s.docLinks || []).slice(),
    docNames: (s.docLinks || []).map(docTitle),
    personLinks: (s.personLinks || []).map((l) => ({ relationsId: l.relationsId, personId: l.personId ?? null })),
    personNames: (s.personLinks || []).map(personDesc)
  }
}

// 时间轴 SVG 导出：主线与各分支渲染为并排多列（branch as columns），
// 并在 <metadata> 内嵌结构化 JSON（章节 ID / 人物关联 / 分支全量数据），
// 导入时优先读取元数据完整复原；画面文本仅作人工阅读与旧版兼容用途
export function buildTimelineSvg(tl, article) {
  const COL_W = 640
  const COL_GAP = 48
  const PAD = 40
  const spineOff = 110
  const textOff = spineOff + 26
  const charW = 15
  const lineH = 24
  const perLine = Math.max(8, Math.floor((COL_W - textOff - PAD) / charW))

  const docTitle = (id) => article?.children.find((c) => c.id === id)?.title || '（已删除）'
  const personDesc = (l) => {
    const rel = article?.children.find((c) => c.id === l.relationsId)
    if (!rel) return '（已删除）'
    if (!l.personId) return rel.title
    const p = rel.persons.find((x) => x.id === l.personId)
    return `${rel.title} · ${p ? p.name || '（未命名）' : '（已删除人物）'}`
  }

  function wrapByCount(text, n) {
    const out = []
    for (const raw of String(text || '').split('\n')) {
      if (!raw) {
        out.push('')
        continue
      }
      for (let i = 0; i < raw.length; i += n) out.push(raw.slice(i, i + n))
    }
    return out
  }

  const cols = [
    { kind: 'main', title: tl.title || '时间轴', segments: tl.segments || [] },
    ...(tl.branches || []).map((b) => ({ kind: 'branch', title: `⑂ ${b.title || 'Branch'}`, segments: b.segments || [] }))
  ]

  // 各列独立排版：列宽一致，纵向高度取最高列
  const laid = cols.map((col) => {
    let y = PAD + 46
    const items = (col.segments || []).map((s, i) => {
      const lines = wrapByCount(s.event || '（无事件）', perLine)
      const descLines = s.desc ? wrapByCount(s.desc, perLine) : []
      const links = []
      if (s.docLinks?.length) links.push(`关联章节：${s.docLinks.map(docTitle).join('、')}`)
      if (s.personLinks?.length) links.push(`关联人物：${s.personLinks.map(personDesc).join('、')}`)
      const linkLines = links.flatMap((l) => wrapByCount(l, perLine))
      const top = y
      const h = 14 + (lines.length + descLines.length + linkLines.length) * lineH + 22
      y += h
      return { s, i, lines, descLines, linkLines, top, h }
    })
    return { col, items, bottom: y }
  })

  const H = Math.max(...laid.map((c) => c.bottom), PAD + 100) + PAD
  const W = cols.length * COL_W + (cols.length - 1) * COL_GAP

  // 分叉点以主线序号表达（导入按新 id 重建引用）；分叉点已删除时为 null
  const forkIndexOf = (b) => {
    const idx = (tl.segments || []).findIndex((s) => s.id === b.fromSegId)
    return idx >= 0 ? idx : null
  }
  const meta = {
    format: 'writing-studio-timeline',
    version: 1,
    title: tl.title || '时间轴',
    segments: (tl.segments || []).map((s) => timelineSegMeta(s, article)),
    branches: (tl.branches || []).map((b) => ({
      title: b.title || 'Branch',
      forkIndex: forkIndexOf(b),
      segments: (b.segments || []).map((s) => timelineSegMeta(s, article))
    }))
  }

  const parts = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`) // nosemgrep: html-in-template-string
  parts.push(`<metadata>${escXml(JSON.stringify(meta))}</metadata>`) // nosemgrep: html-in-template-string
  parts.push(`<rect width="${W}" height="${H}" fill="#ffffff"></rect>`) // nosemgrep: html-in-template-string
  laid.forEach(({ col, items }, ci) => {
    const colX = ci * (COL_W + COL_GAP)
    const spineX = colX + spineOff
    const textX = colX + textOff
    // 列头：主线为时间轴标题，分支为「⑂ 分支名」
    parts.push(
      `<text x="${colX}" y="${PAD + 26}" font-size="${col.kind === 'main' ? 18 : 15}" font-weight="bold" fill="${col.kind === 'main' ? '#1f2937' : '#d97706'}">${escXml(col.title)}</text>` // nosemgrep: html-in-template-string
    )
    // 分支列主轴以虚线与主线区分
    parts.push(
      `<line x1="${spineX}" y1="${PAD + 40}" x2="${spineX}" y2="${H - PAD}" stroke="#cbd5e1" stroke-width="2"${col.kind === 'branch' ? ' stroke-dasharray="5 4"' : ''}></line>` // nosemgrep: html-in-template-string
    )
    for (const it of items) {
      const cy = it.top + 12
      parts.push(`<circle cx="${spineX}" cy="${cy}" r="5" fill="#2563eb"></circle>`) // nosemgrep: html-in-template-string
      // 分叉点标记：主线节点上有分支生出
      const forked =
        col.kind === 'main' && (tl.branches || []).some((b) => forkIndexOf(b) === it.i)
      if (forked)
        parts.push(
          `<circle cx="${spineX}" cy="${cy}" r="10" fill="none" stroke="#d97706" stroke-width="1.5"></circle>` // nosemgrep: html-in-template-string
        )
      parts.push(
        `<text x="${spineX - 16}" y="${cy + 5}" text-anchor="end" font-size="14" fill="#d97706">${escXml(it.s.time || '（无时间）')}</text>` // nosemgrep: html-in-template-string
      )
      let ty = cy + 10
      for (const l of it.lines) {
        ty += lineH
        parts.push(
          `<text x="${textX}" y="${ty}" font-size="15" fill="#1f2937">${escXml(l)}</text>` // nosemgrep: html-in-template-string
        )
      }
      for (const l of it.descLines) {
        ty += lineH
        parts.push(
          `<text x="${textX}" y="${ty}" font-size="12" fill="#475569">${escXml(l)}</text>` // nosemgrep: html-in-template-string
        )
      }
      for (const l of it.linkLines) {
        ty += lineH
        parts.push(
          `<text x="${textX}" y="${ty}" font-size="12" fill="#6b7280">${escXml(l)}</text>` // nosemgrep: html-in-template-string
        )
      }
    }
  })
  parts.push('</svg>')
  return parts.join('\n')
}

export async function saveFile(name, data, mime) {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data
  if (typeof window !== 'undefined' && window.electronAPI?.exportFile) {
    const buf = new Uint8Array(await blob.arrayBuffer())
    return window.electronAPI.exportFile({ name, data: buf, mime })
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return { saved: true }
}

export async function exportChapters(docs, format, baseName, docFormat) {
  if (!docs.length) throw new Error('没有可导出的章节内容')
  const name = (baseName || '章节').replace(/[\\/:*?"<>|]/g, '_')
  if (format === 'md') return saveFile(`${name}.md`, buildMarkdown(docs), 'text/markdown;charset=utf-8')
  if (format === 'rtf') {
    const rtf = buildRtf(baseName || '章节', chaptersToSections(docs), docFormat?.fontSize || 16, false)
    return saveFile(`${name}.rtf`, rtf, 'application/rtf')
  }
  if (format === 'png') {
    const blob = await buildPng(docs, docFormat)
    return saveFile(`${name}.png`, blob, 'image/png')
  }
  throw new Error('不支持的导出格式')
}

// ---------- PDF 导出：构建打印用 HTML，由主进程渲染为 PDF ----------
function escapeHtmlText(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export async function exportChaptersPdf(docs, baseName, docFormat) {
  if (!docs.length) throw new Error('没有可导出的章节内容')
  const fontSize = docFormat?.fontSize || 16
  const pt = Math.max(9, Math.round(fontSize * 0.75))
  const body = docs
    .map((d) => {
      const paras = htmlToRuns(d.content)
      const list = paras.length ? paras : [[{ text: '（空）', bold: false, italic: false }]]
      const parasHtml = list
        .map((runs) => {
          const inner = runs
            .map((r) => {
              let s = escapeHtmlText(r.text).replace(/\n/g, '<br/>')
              if (r.bold) s = `<b>${s}</b>` // nosemgrep: html-in-template-string
              if (r.italic) s = `<i>${s}</i>` // nosemgrep: html-in-template-string
              return s
            })
            .join('')
          return `<p>${inner || '&nbsp;'}</p>` // nosemgrep: html-in-template-string
        })
        .join('')
      return `<h2>${escapeHtmlText(d.title || '（未命名章节）')}</h2>${parasHtml}` // nosemgrep: html-in-template-string
    })
    .join('')
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><style>` +
    `body{font-family:"Microsoft YaHei","SimSun",sans-serif;font-size:${pt}pt;line-height:1.9;color:#111111;}` +
    `h1{font-size:${(pt * 1.4).toFixed(1)}pt;text-align:center;margin:0 0 20px;}` +
    // 每个章节标题前强制分页，全书 PDF 按章节逐页显示
    `h2{font-size:${(pt * 1.15).toFixed(1)}pt;margin:22px 0 10px;border-bottom:1px solid #dddddd;padding-bottom:4px;page-break-before:always;}` +
    `p{margin:0 0 6px;text-indent:2em;}` + // nosemgrep: missing-template-string-indicator
    `</style></head><body><h1>${escapeHtmlText(baseName || '章节')}</h1>${body}</body></html>` // nosemgrep: html-in-template-string
  const name = (baseName || '章节').replace(/[\\/:*?"<>|]/g, '_')
  if (typeof window !== 'undefined' && window.electronAPI?.exportPdf) {
    return window.electronAPI.exportPdf({ name: `${name}.pdf`, html })
  }
  throw new Error('PDF 导出仅支持桌面版（Electron）环境')
}

// ---------- 多文件导出：桌面端选一次文件夹写入全部文件，浏览器端逐个下载 ----------
export async function saveFiles(files) {
  if (!files.length) throw new Error('没有可导出的内容')
  const api = typeof window !== 'undefined' ? window.electronAPI : null
  if (api?.exportFolder) {
    const payload = files.map((f) => ({ name: f.name, data: new TextEncoder().encode(f.data) }))
    return api.exportFolder(payload)
  }
  let last = { saved: true }
  for (const f of files) last = await saveFile(f.name, f.data, f.mime || 'application/rtf')
  return last
}

// ---------- CSV 导出 ----------
function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

function csvTable(headers, rows) {
  const lines = [headers, ...rows].map((r) => r.map(csvCell).join(','))
  return '\uFEFF' + lines.join('\r\n')
}

export function relationsToCsv(rel) {
  const { headers, rows } = relationsRows(rel, true)
  return csvTable(headers, rows)
}

export function timelineToCsv(tl, article) {
  const docTitle = (id) => article?.children.find((c) => c.id === id)?.title || '（已删除）'
  const personDesc = (l) => {
    const rel = article?.children.find((c) => c.id === l.relationsId)
    if (!rel) return '（已删除）'
    if (!l.personId) return rel.title
    const p = rel.persons.find((x) => x.id === l.personId)
    return `${rel.title} · ${p ? p.name || '（未命名）' : '（已删除人物）'}`
  }
  // 章节关联同时导出标题（可读）与 ID（可复原）：导入优先按 ID 关联，标题列兜底旧版
  // 分支以扁平 + 两列式呈现：「所属分支」标明行归属，「分叉点」用 #主线序号 还原 fromSegId
  const headers = ['时间', '事件', '描述', '关联章节', '关联人物', '所属分支', '分叉点', '章节 ID']
  const rows = []
  const rowOf = (s, branch, fork) => [
    s.time || '',
    s.event || '',
    s.desc || '',
    s.docLinks?.length ? s.docLinks.map(docTitle).join('、') : '',
    s.personLinks?.length ? s.personLinks.map(personDesc).join('、') : '',
    branch,
    fork,
    s.docLinks?.length ? s.docLinks.join('、') : ''
  ]
  const forkOf = (b) => {
    const idx = (tl.segments || []).findIndex((s) => s.id === b.fromSegId)
    return idx >= 0 ? `#${idx + 1}` : '（分叉点已删除）'
  }
  for (const s of tl.segments || []) rows.push(rowOf(s, '', ''))
  for (const b of tl.branches || []) {
    const fork = forkOf(b)
    for (const s of b.segments || []) rows.push(rowOf(s, b.title || 'Branch', fork))
  }
  return csvTable(headers, rows)
}

// ---------- 导入：CSV / SVG 文件解析 ----------
function splitCsvLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else q = false
      } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((f) => f.trim())
}

export function parseTableText(text) {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
  let hi = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim()) {
      hi = i
      break
    }
  }
  if (hi < 0) return null
  const headers = splitCsvLine(lines[hi])
  const rows = []
  for (let i = hi + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const cells = splitCsvLine(lines[i])
    while (cells.length < headers.length) cells.push('')
    rows.push(cells.slice(0, headers.length))
  }
  return { headers, rows }
}

function headerIndex(headers, patterns) {
  for (const pat of patterns) {
    const i = headers.findIndex((h) => pat.test(String(h || '')))
    if (i >= 0) return i
  }
  return -1
}

export function detectTableKind(headers) {
  if (headerIndex(headers, [/关系对象|关系人/]) >= 0) return 'relations'
  if (headerIndex(headers, [/人物名称|^人物$|名称/]) >= 0 && headerIndex(headers, [/阵营/]) >= 0) return 'relations'
  if (headerIndex(headers, [/事件/]) >= 0 && headerIndex(headers, [/时间|日期/]) >= 0) return 'timeline'
  return null
}

function parseCoord(v) {
  const n = parseFloat(String(v ?? '').trim())
  return Number.isFinite(n) ? n : null
}

export function parseRelationsTable(t) {
  const { headers, rows } = t
  const iGraph = headerIndex(headers, [/图谱标题/, /^图谱$/])
  const iName = headerIndex(headers, [/人物名称/, /^人物$/, /名称/])
  if (iName < 0) return null
  const iNote = headerIndex(headers, [/备注/])
  const iBio = headerIndex(headers, [/小传/, /简介/])
  const iFac = headerIndex(headers, [/阵营/])
  const iTo = headerIndex(headers, [/关系对象/, /关系人/])
  const iLabel = headerIndex(headers, [/关系描述/, /^关系$/])
  const iDark = headerIndex(headers, [/暗线/])
  const iX = headerIndex(headers, [/^x\s*坐标$/i])
  const iY = headerIndex(headers, [/^y\s*坐标$/i])
  // 图谱标题：取首个非空单元格（同一张表内应一致）；旧版 CSV 无此列 → 空串，导入方回落默认名
  let title = ''
  if (iGraph >= 0) {
    for (const r of rows) {
      const v = (r[iGraph] || '').trim()
      if (v) {
        title = v
        break
      }
    }
  }
  const persons = []
  const edges = []
  const seen = new Set()
  for (const r of rows) {
    const name = (r[iName] || '').trim()
    const to = iTo >= 0 ? (r[iTo] || '').trim() : ''
    if (name && !seen.has(name)) {
      seen.add(name)
      persons.push({
        name,
        note: iNote >= 0 ? r[iNote] || '' : '',
        bio: iBio >= 0 ? r[iBio] || '' : '',
        x: iX >= 0 ? parseCoord(r[iX]) : null,
        y: iY >= 0 ? parseCoord(r[iY]) : null,
        factions:
          iFac >= 0
            ? String(r[iFac] || '')
                .split(/[\/、,，;；]/)
                .map((x) => x.trim())
                .filter(Boolean)
            : []
      })
    }
    if (to) {
      // 暗线列：是 / 暗线 / true 视为暗线，其余（否 / 空 / 旧文件无此列）为普通关系
      const dark = iDark >= 0 ? /^(是|暗线|true|y)$/i.test(String(r[iDark] || '').trim()) : false
      edges.push({ from: name, to, label: iLabel >= 0 ? (r[iLabel] || '').trim() : '', hidden: dark })
    }
  }
  return { persons, edges, title }
}

export function parseTimelineTable(t) {
  const { headers, rows } = t
  const iTl = headerIndex(headers, [/时间轴/])
  const iTime = headerIndex(headers, [/时间/, /日期/])
  const iEvent = headerIndex(headers, [/事件/])
  const iDesc = headerIndex(headers, [/描述/])
  const iDocs = headerIndex(headers, [/关联章节/, /章节(?!\s*id)/i])
  const iDocIds = headerIndex(headers, [/章节\s*id/i])
  const iPersons = headerIndex(headers, [/人物/])
  const iBranch = headerIndex(headers, [/所属分支/])
  const iFork = headerIndex(headers, [/分叉点/])
  const splitList = (v) =>
    String(v || '')
      .split('、')
      .map((x) => x.trim())
      .filter(Boolean)
  const groups = new Map()
  for (const r of rows) {
    const event = (iEvent >= 0 ? r[iEvent] || '' : '').trim()
    if (!event) continue
    const tlName = iTl >= 0 ? (r[iTl] || '').trim() : ''
    const key = tlName || '时间轴'
    if (!groups.has(key)) groups.set(key, { title: tlName || '时间轴', segments: [], branches: [] })
    const g = groups.get(key)
    const seg = {
      time: iTime >= 0 ? (r[iTime] || '').trim() : '',
      event,
      desc: iDesc >= 0 ? (r[iDesc] || '').trim() : '',
      docs: iDocs >= 0 ? splitList(r[iDocs]) : [],
      docIds: iDocIds >= 0 ? splitList(r[iDocIds]) : [],
      persons: iPersons >= 0 ? splitList(r[iPersons]) : []
    }
    const branchName = iBranch >= 0 ? (r[iBranch] || '').trim() : ''
    if (branchName) {
      // 分支行：同一分支的多行按「所属分支」聚合；分叉点为 #主线序号（分叉点已删除时为 null）
      let b = g.branches.find((x) => x.title === branchName)
      if (!b) {
        const fm = (iFork >= 0 ? r[iFork] || '' : '').trim().match(/^#(\d+)$/)
        b = { title: branchName, forkIndex: fm ? Math.max(0, Number(fm[1]) - 1) : null, segments: [] }
        g.branches.push(b)
      }
      b.segments.push(seg)
    } else {
      g.segments.push(seg)
    }
  }
  return [...groups.values()]
}

// ---------- 导入：SVG 反解析（导出 SVG 的结构化还原） ----------
function parseSvgDoc(svgText) {
  const doc = new DOMParser().parseFromString(String(svgText || ''), 'image/svg+xml')
  if (doc.querySelector('parsererror')) return null
  return doc
}

function svgNum(el, attr) {
  const n = parseFloat(el?.getAttribute?.(attr))
  return Number.isFinite(n) ? n : NaN
}

// 人物关系 SVG → { persons, edges }：节点圆 r=SVG_R（描边即第一阵营颜色），
// 内圈环 r=14 为第二阵营颜色（旧格式为右上角阵营色点，同样兼容）；
// 颜色须为 FACTION_COLORS 成员，导入时直接作为阵营色与名称占位
export function parseRelationsSvg(svgText) {
  const doc = parseSvgDoc(svgText)
  if (!doc) return null
  // 图谱标题：新版导出挂 data-ws-title；旧版导出无属性 → 空串，导入方回落默认名
  const graphTitle = (doc.querySelector('svg')?.getAttribute('data-ws-title') || '').trim()
  const persons = []
  const centers = []
  for (const g of doc.querySelectorAll('g')) {
    const main = [...g.querySelectorAll('circle')].find((c) => Math.round(svgNum(c, 'r')) === SVG_R)
    if (!main) continue
    const cx = svgNum(main, 'cx')
    const cy = svgNum(main, 'cy')
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue
    const nameEl = [...g.querySelectorAll('text')].find((t) => Math.abs(svgNum(t, 'y') - (cy + 38)) < 2)
    // 第二阵营：内圈环（r=14）；旧格式的阵营色点（r=4.5，右上角）仅在描边无效时兜底
    const ring = [...g.querySelectorAll('circle')].find((c) => c !== main && Math.round(svgNum(c, 'r')) === 14)
    const dot = [...g.querySelectorAll('circle')].find(
      (c) => c !== main && Math.abs(svgNum(c, 'cx') - (cx + 16)) < 2 && Math.abs(svgNum(c, 'cy') - (cy - 16)) < 2
    )
    const name = (nameEl?.textContent || '').trim()
    // <title> 内为「名称\n小传」或「名称：备注」的合并文本，尽力还原
    const tip = g.querySelector('title')?.textContent || ''
    let bio = ''
    let note = ''
    if (tip.startsWith(name)) {
      const rest = tip.slice(name.length)
      if (rest.startsWith('\n')) bio = rest.slice(1)
      else if (rest.startsWith('：')) note = rest.slice(1)
    }
    const outer = main.getAttribute('stroke') || ''
    const c1 = FACTION_COLORS.includes(outer)
      ? outer
      : dot && FACTION_COLORS.includes(dot.getAttribute('fill'))
        ? dot.getAttribute('fill')
        : ''
    const inner = ring?.getAttribute('stroke') || ''
    const c2 = FACTION_COLORS.includes(inner) ? inner : ''
    const factions = [c1, c2].filter(Boolean)
    persons.push({ name: name || '未命名', note, bio, x: cx, y: cy, factions })
    centers.push({ idx: persons.length - 1, x: cx, y: cy })
  }
  if (!persons.length) return null

  // 边：文档顺序遍历，path 后紧随的 transform 文本即其关系描述；
  // 端点匹配最近的节点圆心（平行偏移线端点仍各自落在对应圆心附近）；
  // 暗线状态优先按 data-ws-* 属性复原（isHidden / secretNote / revealRef），
  // 属性缺失时以虚线视觉兜底判定 isHidden；虚线但完全无属性 = 暗线信息不可读（darkMissing 计数，导入方提示）
  const edges = []
  let darkMissing = 0
  let pending = null
  const nearest = (x, y) => {
    let best = -1
    let bestD = Infinity
    for (const c of centers) {
      const d = Math.hypot(c.x - x, c.y - y)
      if (d < bestD) {
        bestD = d
        best = c.idx
      }
    }
    return best
  }
  for (const el of doc.querySelectorAll('path, text[transform]')) {
    if (el.tagName === 'path') {
      const m = (el.getAttribute('d') || '').match(/^M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s+L\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/)
      pending = m ? { from: nearest(+m[1], +m[2]), to: nearest(+m[3], +m[4]), el } : null
    } else if (pending) {
      const label = (el.textContent || '').trim()
      if (pending.from >= 0 && pending.to >= 0) {
        const p = pending.el
        const hasAttrs = p.getAttribute('data-ws-hidden') !== null
        const dashed = !!p.getAttribute('stroke-dasharray')
        const hidden = p.getAttribute('data-ws-hidden') === '1' || dashed
        const reveal = (p.getAttribute('data-ws-reveal') || '').split('|')
        edges.push({
          from: persons[pending.from].name,
          to: persons[pending.to].name,
          label,
          hidden,
          secret: p.getAttribute('data-ws-secret') || '',
          revealRef: reveal.length === 2 && reveal[0] && reveal[1] ? { tlId: reveal[0], segId: reveal[1] } : null
        })
        if (hidden && !hasAttrs) darkMissing++
      }
      pending = null
    }
  }
  return { persons, edges, darkMissing, title: graphTitle }
}

// 时间轴 SVG → [{ title, segments, branches? }]（一个文件对应一个时间轴）：
// 新版导出在 <metadata> 内嵌结构化 JSON（章节 ID / 人物引用 / 分支全量），优先读取完整复原；
// 元数据缺失（旧版导出）或损坏时回退视觉结构解析：段起点为 fill=#2563eb 圆点，
// 段内容按 y 区间归属，颜色区分时间/事件/描述/链接行
export function parseTimelineSvg(svgText) {
  const doc = parseSvgDoc(svgText)
  if (!doc) return null
  const metaRaw = doc.querySelector('metadata')?.textContent?.trim()
  if (metaRaw) {
    try {
      const meta = JSON.parse(metaRaw)
      if (meta && meta.format === 'writing-studio-timeline' && Array.isArray(meta.segments)) {
        const mapSeg = (s) => ({
          time: s.time || '',
          event: s.event || '',
          desc: s.desc || '',
          descHidden: !!s.descHidden,
          docs: Array.isArray(s.docNames) ? s.docNames : [],
          docIds: Array.isArray(s.docLinks) ? s.docLinks : [],
          persons: Array.isArray(s.personNames) ? s.personNames : [],
          personRefs: Array.isArray(s.personLinks) ? s.personLinks : []
        })
        return [
          {
            title: meta.title || '时间轴',
            segments: meta.segments.map(mapSeg),
            branches: (Array.isArray(meta.branches) ? meta.branches : []).map((b) => ({
              title: b.title || 'Branch',
              // 分叉点以主线序号表示；null = 分叉点已删除（导入后保留为无分叉分支）
              forkIndex: Number.isInteger(b?.forkIndex) && b.forkIndex >= 0 ? b.forkIndex : null,
              segments: (Array.isArray(b?.segments) ? b.segments : []).map(mapSeg)
            })),
            fromMeta: true
          }
        ]
      }
    } catch {
      // 元数据损坏：回退视觉解析
    }
  }
  const allTexts = [...doc.querySelectorAll('text')]
  const title = (allTexts.find((t) => svgNum(t, 'y') === 34)?.textContent || '').trim()
  const marks = [...doc.querySelectorAll('circle')]
    .filter((c) => (c.getAttribute('fill') || '') === '#2563eb' && Number.isFinite(svgNum(c, 'cy')))
    .map((c) => svgNum(c, 'cy'))
    .sort((a, b) => a - b)
  if (!marks.length) return null

  const segs = marks.map((cy, i) => {
    const next = i + 1 < marks.length ? marks[i + 1] : Infinity
    const body = allTexts.filter((t) => {
      const y = svgNum(t, 'y')
      // 时间行 y = cy+5 恰在段起点圆心下方，用 >= 纳入
      return y >= cy + 5 && y < next
    })
    const timeEl = body.find((t) => (t.getAttribute('fill') || '') === '#d97706')
    const time = (timeEl?.textContent || '').trim()
    const rest = body.filter((t) => t !== timeEl)
    const byColor = (color, fontSize) =>
      rest
        .filter((t) => (t.getAttribute('fill') || '') === color && Math.round(parseFloat(t.getAttribute('font-size') || '0')) === fontSize)
        .map((t) => t.textContent || '')
        .join('')
    // 事件行可折行，直接拼接还原原文本
    const event = byColor('#1f2937', 15)
    const desc = byColor('#475569', 12)
    // 链接行前缀标识类别，多行拼接后按前缀切段再以「、」拆分还原列表；
    // 两类链接共存时，需在「关联人物：」处截断章节段，避免章节名吞掉人物前缀
    const linkText = byColor('#6b7280', 12)
    const splitList = (seg) =>
      seg
        .split('、')
        .map((x) => x.trim())
        .filter(Boolean)
    const PERSON_PREFIX = '关联人物：'
    let docs = []
    let persons = []
    if (linkText.startsWith('关联章节：')) {
      const rest = linkText.slice('关联章节：'.length)
      const at = rest.indexOf(PERSON_PREFIX)
      docs = splitList(at >= 0 ? rest.slice(0, at) : rest)
      if (at >= 0) persons = splitList(rest.slice(at + PERSON_PREFIX.length))
    } else if (linkText.startsWith(PERSON_PREFIX)) {
      persons = splitList(linkText.slice(PERSON_PREFIX.length))
    }
    return { time: time === '（无时间）' ? '' : time, event: event || '（无事件）', desc, docs, persons }
  })
  return [{ title: title || '时间轴', segments: segs }]
}

