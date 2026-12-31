import { reactive, toRaw } from 'vue'
import { storage } from './storage'

export const uid = () =>
  globalThis.crypto?.randomUUID
    ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)

export const FONT_SIZES = [12, 14, 16, 18, 20, 22, 24]

// 日期键：YYYY-MM-DD（本地时区）
export function dateKey(ts = Date.now()) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export const FACTION_COLORS = [
  '#e05d5d',
  '#e08a3c',
  '#3ca46a',
  '#3c7de0',
  '#8a5de0',
  '#d45db3',
  '#5db8d4',
  '#8a9440'
]

// 导入确认框的明细文案：列出将被备份版本覆盖的文章 / 灵感标题（最多展示 6 个）
export function backupPreviewText(pv) {
  const fmt = (name, part) => {
    const covered = part.overlap.length
      ? `覆盖 ${part.overlap.length} 项（${part.overlap.slice(0, 6).join('、')}${part.overlap.length > 6 ? ' 等' : ''}）`
      : '无同名覆盖'
    return `${name}：补入 ${part.fresh} 项，${covered}`
  }
  return `${fmt('文章', pv.articles)}\n${fmt('灵感', pv.inspirations)}`
}

// 实体解码：借 DOMParser 的 textarea RCDATA 语义，只解码 HTML 实体、原文本中的标签字符原样保留，
// 与旧 textarea.innerHTML 方案行为一致，且不把不可信字符串赋给 innerHTML（insecure-innerhtml 规则）
export function decodeEntities(s) {
  if (typeof DOMParser === 'undefined') return s
  const doc = new DOMParser().parseFromString(`<textarea>${String(s)}</textarea>`, 'text/html') // nosemgrep: html-in-template-string
  const el = doc.querySelector('textarea')
  return el ? el.value : s
}

// countWords 结果缓存：同一次按键会触发模板字数、总字数、码字统计等多处重复计算，
// 缓存命中可避免对同一内容反复做 DOM 解码与正则统计，保证文本框输入流畅。
// 超限时逐出最旧一条（LRU），避免整体清空导致下一轮全部重算造成输入卡顿
const wordCountCache = new Map()
const WORD_CACHE_MAX = 120

export function countWords(html) {
  const key = String(html || '')
  const hit = wordCountCache.get(key)
  if (hit !== undefined) return hit
  const stripped = key
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
  const text = decodeEntities(stripped)
  const words = (text.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []).length
  // 汉字与日语假名均按单字计数（假名含平假名、片假名、半角片假名、片假名扩展及「々」）
  const cjk = (text.match(/[\u3005\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/g) || []).length
  const n = words + cjk
  if (wordCountCache.size >= WORD_CACHE_MAX) {
    wordCountCache.delete(wordCountCache.keys().next().value)
  }
  wordCountCache.set(key, n)
  return n
}

// ---------- 数据结构版本迁移 ----------
// 持久化数据结构变更时递增 DATA_VERSION，并在 MIGRATIONS 补一条「N → N+1」升级函数；
// 加载时按数据中记录的版本逐级升级到当前结构，保证旧版本软件生成的数据文件升级后仍可正常打开。
// 未记录版本的数据视为 v1（当前线上数据均为此格式）
export const DATA_VERSION = 2

const MIGRATIONS = {
  // v1 → v2：章节 content 统一为 HTML 富文本、rich 标记废弃（新代码按 HTML 直接解析，无需转换）
  1: (d) => d
}

// ---------- 结构归一化与悬空引用修剪 ----------
// normalize 在每次加载 / 导入时运行：补默认值、执行版本迁移、修剪指向不存在对象的引用，
// 保证损坏或手改过的数据文件也能被修复为可用的自洽状态

// 单条时间轴文段规范化：主线与分支 segments 共用
function normalizeSegment(s) {
  s.id ||= uid()
  s.time ||= ''
  s.event ||= ''
  s.desc ||= ''
  if (typeof s.descHidden !== 'boolean') s.descHidden = false
  s.docLinks ||= []
  s.personLinks ||= []
}

function normalizeChild(c) {
  c.id ||= uid()
  if (c.type === 'timeline') {
    c.title ||= '时间轴'
    c.segments ||= []
    for (const s of c.segments) normalizeSegment(s)
    // 剧情推演分支线：旧数据补默认 []；每条分支补 id / 标题 / 分叉点 / 创建时间
    c.branches ||= []
    for (const b of c.branches) {
      b.id ||= uid()
      b.title ||= 'Branch'
      b.fromSegId ||= null
      b.createdAt ||= Date.now()
      b.segments ||= []
      for (const s of b.segments) normalizeSegment(s)
    }
  } else if (c.type === 'relations') {
    c.title ||= '人物关系'
    c.persons ||= []
    c.edges ||= []
    c.factions ||= []
    const factionIds = new Set(c.factions.map((f) => f.id))
    for (const p of c.persons) {
      p.id ||= uid()
      p.name ||= ''
      p.note ||= ''
      p.bio ||= ''
      if (!Array.isArray(p.factionIds)) p.factionIds = p.factionId ? [p.factionId] : []
      // 只保留确实存在的阵营引用
      p.factionIds = p.factionIds.filter((fid) => factionIds.has(fid))
      p.factionId = p.factionIds[0] || null
      if (typeof p.x !== 'number') p.x = 100
      if (typeof p.y !== 'number') p.y = 100
    }
    for (const f of c.factions) {
      f.id ||= uid()
      f.name ||= ''
      f.desc ||= ''
      if (!FACTION_COLORS.includes(f.color)) f.color = FACTION_COLORS[0]
    }
    // 修剪指向不存在人物（或两端相同）的关系线
    const personIds = new Set(c.persons.map((p) => p.id))
    c.edges = c.edges.filter((e) => e && personIds.has(e.from) && personIds.has(e.to) && e.from !== e.to)
    for (const e of c.edges) {
      e.id ||= uid()
      e.label ||= ''
      // 暗线字段：旧数据 / 导入数据补默认值；revealRef 引用无效时置 null（有效性在展示层兜底）
      e.isHidden = typeof e.isHidden === 'boolean' ? e.isHidden : false
      e.secretNote = typeof e.secretNote === 'string' ? e.secretNote : ''
      e.revealRef =
        e.revealRef && typeof e.revealRef.tlId === 'string' && typeof e.revealRef.segId === 'string'
          ? { tlId: e.revealRef.tlId, segId: e.revealRef.segId }
          : null
    }
  } else {
    c.type = 'doc'
    c.title ||= '章节'
    c.content ||= ''
  }
  return c
}

// 文章内跨子项引用修剪：时间轴文段的章节 / 人物关联指向已删除对象时直接清除
function pruneArticleReferences(a) {
  const docIds = new Set(a.children.filter((c) => c.type === 'doc').map((c) => c.id))
  const relPersons = new Map()
  for (const c of a.children) {
    if (c.type === 'relations') relPersons.set(c.id, new Set(c.persons.map((p) => p.id)))
  }
  for (const c of a.children) {
    if (c.type !== 'timeline') continue
    // 主线与分支文段统一修剪：导入 / 手改数据中分支的悬空引用同样不能带进运行时
    const visit = (s) => {
      s.docLinks = (s.docLinks || []).filter((id) => docIds.has(id))
      s.personLinks = (s.personLinks || []).filter(
        (l) => l && relPersons.has(l.relationsId) && (l.personId == null || relPersons.get(l.relationsId).has(l.personId))
      )
    }
    for (const s of c.segments) visit(s)
    for (const b of c.branches || []) for (const s of b.segments) visit(s)
  }
}

function normalizeArticle(a) {
  a.id ||= uid()
  a.title ||= '未命名文章'
  a.content ||= ''
  a.createdAt ||= Date.now()
  a.updatedAt ||= Date.now()
  a.children ||= []
  if (!a.docFormat || typeof a.docFormat !== 'object') a.docFormat = {}
  if (typeof a.docFormat.indent !== 'boolean') a.docFormat.indent = true
  // 打字机模式永久开启：历史数据中手动关闭过的文章也强制恢复
  a.docFormat.typewriter = true
  if (!FONT_SIZES.includes(a.docFormat.fontSize)) a.docFormat.fontSize = 16
  for (const c of a.children) normalizeChild(c)
  pruneArticleReferences(a)
  return a
}

// 数据归一化入口：按 dataVersion 逐级迁移后补全结构并修剪悬空引用，供加载 / 导入 / 测试共用
export function normalize(raw) {
  const d = raw && typeof raw === 'object' ? raw : {}
  const from = Number.isInteger(d.dataVersion) && d.dataVersion >= 1 ? d.dataVersion : 1
  for (let v = from; v < DATA_VERSION; v++) {
    try {
      MIGRATIONS[v]?.(d)
    } catch (err) {
      // 格式串保持常量，版本号与错误对象作为独立参数记录，避免外部数据进入格式串
      console.error('[store] data migration failed: version', v, err)
      break
    }
  }
  d.dataVersion = DATA_VERSION
  const articles = Array.isArray(d.articles) ? d.articles : []
  const inspirations = Array.isArray(d.inspirations) ? d.inspirations : []
  for (const i of inspirations) {
    i.id ||= uid()
    i.title ||= '未命名灵感'
    i.content ||= ''
    i.createdAt ||= Date.now()
    i.updatedAt ||= Date.now()
  }
  for (const a of articles) normalizeArticle(a)
  // 回收站：删除的文章 / 灵感 / 子项暂存于此，条目本身也做归一化，恢复时即为当前结构
  const trash = (Array.isArray(d.trash) ? d.trash : []).filter((t) => {
    if (!t || typeof t !== 'object' || !t.item || typeof t.item !== 'object') return false
    t.id ||= uid()
    t.kind = t.kind === 'inspiration' || t.kind === 'child' ? t.kind : 'article'
    t.deletedAt = typeof t.deletedAt === 'number' ? t.deletedAt : Date.now()
    if (t.kind === 'article') normalizeArticle(t.item)
    else if (t.kind === 'child') normalizeChild(t.item)
    else {
      t.item.id ||= uid()
      t.item.title ||= '未命名灵感'
      t.item.content ||= ''
    }
    return true
  })
  const stats = d.stats && typeof d.stats === 'object' ? d.stats : {}
  stats.words = stats.words && typeof stats.words === 'object' ? stats.words : {}
  stats.duration = stats.duration && typeof stats.duration === 'object' ? stats.duration : {}
  if (typeof stats.totalWordsSnapshot !== 'number') stats.totalWordsSnapshot = -1
  if (
    !stats.dayStart ||
    typeof stats.dayStart !== 'object' ||
    typeof stats.dayStart.date !== 'string' ||
    typeof stats.dayStart.total !== 'number'
  ) {
    stats.dayStart = null
  }
  return { articles, inspirations, stats, trash, dataVersion: DATA_VERSION }
}

// 清理时间轴（主线 + 全部分支）文段中的引用：clean* 系列共用遍历骨架
function eachTimelineSegment(article, fn) {
  for (const c of article.children) {
    if (c.type !== 'timeline') continue
    for (const s of c.segments) fn(s)
    for (const b of c.branches || []) for (const s of b.segments) fn(s)
  }
}

function cleanDocReferences(article, docId) {
  eachTimelineSegment(article, (s) => {
    s.docLinks = s.docLinks.filter((id) => id !== docId)
  })
}

function cleanRelationsReferences(article, relationsId) {
  eachTimelineSegment(article, (s) => {
    s.personLinks = s.personLinks.filter((l) => l.relationsId !== relationsId)
  })
}

function cleanPersonReferences(article, personId) {
  eachTimelineSegment(article, (s) => {
    s.personLinks = s.personLinks.filter((l) => l.personId !== personId)
  })
}

// ---------- 持久化调度 ----------
// 保存触发全部走显式事件（store 变更方法 / 输入事件 / 关窗），不再使用全局深度监听：
// 深度监听在每次按键后同步遍历整棵数据树，大文本下是输入卡顿的根源
let saveTimer = null
let isSaving = false
// 保存进行中标记：isSaving 期间到来的输入不能直接丢弃（会丢字），
// 置位后由 persist 的 finally 补一次防抖保存，保证改动必落盘
let pendingSave = false
// 上次落盘时间与 MaxWait：防抖防的是零碎写盘，MaxWait 防的是「连续输入永不落盘」——
// 用户不停打字时每次按键都会重置 2s 防抖，距上次落盘满 5s 必须强制写一次，
// 断电 / 崩溃时的最大丢失窗口即为 5s
let lastPersistAt = 0
const SAVE_DEBOUNCE_MS = 2000
const SAVE_MAX_WAIT_MS = 5000
// 「已自动保存」淡出定时器
let savedFadeTimer = null

// 右下角保存状态指示（瞬态，不参与持久化）：
// editing=编辑中 saving=保存中 saved=已自动保存 busy=正在处理中 idle=隐藏
// 导出供渲染层入口（看门狗 busy 阶段）复用
export function setSaveStatus(phase, autoFadeMs = 0) {
  store.saveStatus = { phase, ts: Date.now() }
  clearTimeout(savedFadeTimer)
  if (autoFadeMs) {
    const ts = store.saveStatus.ts
    savedFadeTimer = setTimeout(() => {
      if (store.saveStatus.phase === phase && store.saveStatus.ts === ts) setSaveStatus('idle')
    }, autoFadeMs)
  }
}

function persist() {
  pendingSave = false
  isSaving = true
  lastPersistAt = Date.now()
  setSaveStatus('saving')
  // deepToRaw 输出即纯值快照，直接交给 IPC（发送时同步完成序列化），不再额外
  // structuredClone 复制整树；快照到序列化同 tick 内完成，期间无用户代码介入，
  // 共享引用不影响数据一致性
  Promise.resolve(storage.save(deepToRaw(store.data)))
    .catch((err) => {
      console.error('[store] save failed:', err)
      window.dispatchEvent(new CustomEvent('store-save-error', { detail: String(err?.message || err) }))
    })
    .finally(() => {
      isSaving = false
      if (pendingSave) scheduleSave()
      else setSaveStatus('saved', 3000)
    })
}

function scheduleSave() {
  pendingSave = true
  setSaveStatus('editing')
  if (isSaving) return
  clearTimeout(saveTimer)
  // MaxWait：连续输入不停顿时距上次落盘超过 5s，立即强制保存一次
  const sinceLast = lastPersistAt ? Date.now() - lastPersistAt : 0
  if (lastPersistAt && sinceLast >= SAVE_MAX_WAIT_MS) {
    persist()
    return
  }
  // 常规防抖 2s；但 5s MaxWait 窗口更早到期时按窗口到期触发（连续输入也会在 5s 处落盘）
  const wait = lastPersistAt ? Math.min(SAVE_DEBOUNCE_MS, SAVE_MAX_WAIT_MS - sinceLast) : SAVE_DEBOUNCE_MS
  saveTimer = setTimeout(persist, wait)
}

// 递归解包 Vue reactive 代理为纯值对象（structuredClone 无法克隆 Proxy，IPC 亦会失败）。
// toRaw 解开代理外壳，深层子对象在遍历访问时才被代理化，walk 逐层展开；
// seen 表处理循环引用（父子引用、双向链接），输出即纯值快照树
function deepToRaw(obj) {
  const seen = new WeakMap()
  function walk(v) {
    if (v === null || typeof v !== 'object') return v
    const raw = toRaw(v)
    if (seen.has(raw)) return seen.get(raw)
    if (Array.isArray(raw)) {
      const arr = []
      seen.set(raw, arr)
      for (let i = 0; i < raw.length; i++) arr[i] = walk(raw[i])
      return arr
    }
    const out = {}
    seen.set(raw, out)
    for (const k of Object.keys(raw)) out[k] = walk(raw[k])
    return out
  }
  return walk(obj)
}

function saveNow() {
  if (isSaving) return
  clearTimeout(saveTimer)
  persist()
}

export const store = reactive({
  ready: false,
  loadError: false,
  view: 'list',
  currentArticleId: null,
  currentInspirationId: null,
  data: { articles: [], inspirations: [], stats: { words: {}, duration: {}, totalWordsSnapshot: -1 } },
  focus: null,
  // 列头「居中视图」信号：自增触发所有人物关系画布重新居中
  relFitTick: 0,
  // 列头时间轴「新建」信号：指向需要追加文段的时间轴
  segFocus: null,
  // 最近一次章节编辑输入时间，用于统计码字时长
  _lastInput: 0,
  // 右下角保存状态指示（瞬态）：由 setSaveStatus 更新，App.vue 展示
  saveStatus: { phase: 'idle', ts: 0 },

  markWritingActivity() {
    this._lastInput = Date.now()
  },

  // 数据变更统一入口：调度防抖保存 + 防抖字数统计
  touch() {
    scheduleSave()
    scheduleWordDiff()
  },

  async init() {
    try {
      const raw = await storage.load()
      this.data = normalize(raw)
    } catch (err) {
      console.error('[store] init failed:', err)
      this.loadError = true
      this.data = normalize(null)
    }
    this.purgeTrash()
    this.ready = true
  },

  get current() {
    return this.data.articles.find((a) => a.id === this.currentArticleId) || null
  },

  createArticle(title) {
    const now = Date.now()
    const article = {
      id: uid(),
      title,
      content: '',
      createdAt: now,
      updatedAt: now,
      children: [],
      docFormat: { indent: true, typewriter: true, fontSize: 16 }
    }
    this.data.articles.unshift(article)
    this.openArticle(article.id)
    this.touch()
    return article
  },

  // ---------- 回收站：删除的文章 / 灵感 / 子项暂存 30 天，可恢复 ----------
  moveToTrash(kind, item, extra = {}) {
    if (!Array.isArray(this.data.trash)) this.data.trash = []
    this.data.trash.unshift({
      id: uid(),
      kind,
      deletedAt: Date.now(),
      item: JSON.parse(JSON.stringify(item)),
      ...extra
    })
    // 上限 200 条：超出丢弃最旧的，防止回收站无限膨胀
    if (this.data.trash.length > 200) this.data.trash.length = 200
  },

  // 清理超过保留期（30 天）的回收站条目，init 时调用
  purgeTrash() {
    const TRASH_RETENTION = 30 * 24 * 60 * 60 * 1000
    const now = Date.now()
    const keep = (this.data.trash || []).filter((t) => now - t.deletedAt < TRASH_RETENTION)
    if (keep.length !== (this.data.trash || []).length) {
      this.data.trash = keep
      this.touch()
    }
  },

  // 恢复回收站条目；章节所属文章已被彻底删除时返回 null（无法恢复）。
  // 子项插回删除时记录的原序位（originIndex）：删除期间数组变短时取末尾；
  // 旧版回收站条目未记录序位则维持原行为追加到末尾
  restoreTrash(entryId) {
    const t = (this.data.trash || []).find((x) => x.id === entryId)
    if (!t) return null
    if (t.kind === 'article') {
      this.data.articles.unshift(t.item)
    } else if (t.kind === 'inspiration') {
      if (!Array.isArray(this.data.inspirations)) this.data.inspirations = []
      this.data.inspirations.unshift(t.item)
    } else {
      const a = this.data.articles.find((x) => x.id === t.articleId)
      if (!a) return null
      const at = Number.isInteger(t.originIndex)
        ? Math.max(0, Math.min(t.originIndex, a.children.length))
        : a.children.length
      a.children.splice(at, 0, t.item)
      a.updatedAt = Date.now()
    }
    this.data.trash = this.data.trash.filter((x) => x.id !== entryId)
    saveNow()
    return t
  },

  deleteTrashEntry(entryId) {
    const t = (this.data.trash || []).find((x) => x.id === entryId)
    if (!t) return
    this.data.trash = this.data.trash.filter((x) => x.id !== entryId)
    this.touch()
  },

  emptyTrash() {
    this.data.trash = []
    saveNow()
  },

  // 载入示例作品：一键生成含章节、人物关系与时间轴的样例文章，帮助新用户快速了解功能
  loadSample(article) {
    this.data.articles.unshift(article)
    saveNow()
    return article
  },

  // 导入预览：备份与当前数据按 id 求交集，返回将被覆盖 / 将补入的标题明细，供确认框展示
  backupPreview(parsed) {
    const inc = normalize(parsed)
    const curA = new Map(this.data.articles.map((a) => [a.id, a]))
    const curI = new Map((this.data.inspirations || []).map((x) => [x.id, x]))
    const split = (incoming, current) => ({
      overlap: incoming.filter((x) => current.has(x.id)).map((x) => x.title || '未命名'),
      fresh: incoming.filter((x) => !current.has(x.id)).length
    })
    return {
      articles: split(inc.articles, curA),
      inspirations: split(inc.inspirations, curI)
    }
  },

  // 导入冲突检测：备份与当前数据中 id 相同的时间轴 / 人物关系（含阵营）子项目，
  // 返回冲突明细，由导入确认界面供用户逐项选择「使用导入 / 保留现有」
  backupConflicts(parsed) {
    const inc = normalize(parsed)
    const curA = new Map(this.data.articles.map((a) => [a.id, a]))
    const out = []
    for (const a of inc.articles) {
      const cur = curA.get(a.id)
      if (!cur) continue
      const curChildIds = new Set(cur.children.map((c) => c.id))
      for (const c of a.children) {
        if ((c.type === 'timeline' || c.type === 'relations') && curChildIds.has(c.id)) {
          out.push({ id: c.id, type: c.type, title: c.title || '' })
        }
      }
    }
    return out
  },

  deleteArticle(id) {
    const idx = this.data.articles.findIndex((a) => a.id === id)
    if (idx < 0) return
    const [article] = this.data.articles.splice(idx, 1)
    this.moveToTrash('article', article)
    this.touch()
  },

  openArticle(id) {
    this.currentArticleId = id
    this.focus = null
    this.view = 'workspace'
    this.touch()
  },

  back() {
    this.currentArticleId = null
    this.currentInspirationId = null
    this.focus = null
    this.view = 'list'
    this.touch()
  },

  get currentInspiration() {
    return (this.data.inspirations || []).find((i) => i.id === this.currentInspirationId) || null
  },

  createInspiration(title) {
    if (!Array.isArray(this.data.inspirations)) this.data.inspirations = []
    const now = Date.now()
    const insp = { id: uid(), title: title || '未命名灵感', content: '', createdAt: now, updatedAt: now }
    this.data.inspirations.unshift(insp)
    this.touch()
    return insp
  },

  openInspiration(id) {
    this.currentInspirationId = id
    this.view = 'inspiration'
    this.touch()
  },

  deleteInspiration(id) {
    const list = this.data.inspirations || []
    const idx = list.findIndex((i) => i.id === id)
    if (idx >= 0) {
      const [insp] = list.splice(idx, 1)
      this.moveToTrash('inspiration', insp)
    }
    if (this.currentInspirationId === id) {
      this.currentInspirationId = null
      this.view = 'list'
    }
    this.touch()
  },

  addChild(articleId, type, title) {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a) return null
    const base = { doc: '章节', timeline: '时间轴', relations: '人物关系' }[type] || '子项目'
    const child = { id: uid(), type, title: title || base }
    if (type === 'doc') child.content = ''
    if (type === 'timeline') child.segments = []
    if (type === 'relations') {
      child.persons = []
      child.edges = []
      child.factions = []
    }
    a.children.push(child)
    a.updatedAt = Date.now()
    this.touch()
    return child
  },

  removeChild(articleId, childId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a) return
    const idx = a.children.findIndex((c) => c.id === childId)
    if (idx < 0) return
    const child = a.children[idx]
    a.children.splice(idx, 1)
    if (child.type === 'doc') cleanDocReferences(a, childId)
    if (child.type === 'relations') cleanRelationsReferences(a, childId)
    // originIndex：删除时的 children 序位，恢复时插回原位（章节 / 时间轴 / 人物关系通用）
    this.moveToTrash('child', child, { articleId: a.id, articleTitle: a.title, originIndex: idx })
    this.touch()
  },

  childById(article, childId) {
    return article?.children.find((c) => c.id === childId) || null
  },

  // 目录拖拽排序：把章节移到「第 pos 个章节」的序位（pos 为移除该章节后的章节序，0 起），
  // 只重排章节之间的相对顺序，children 里的时间轴 / 人物关系子项位置不动
  moveDoc(articleId, docId, pos) {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a) return
    const idx = a.children.findIndex((c) => c.id === docId)
    if (idx < 0 || a.children[idx].type !== 'doc') return
    const [item] = a.children.splice(idx, 1)
    const docs = a.children.filter((c) => c.type === 'doc')
    const p = Math.max(0, Math.min(pos, docs.length))
    // 插入点：p=0 时插到第一个章节之前；否则插到第 p-1 个章节之后
    let at
    if (p === 0) {
      const first = a.children.findIndex((c) => c.type === 'doc')
      at = first < 0 ? a.children.length : first
    } else {
      at = a.children.findIndex((c) => c.id === docs[p - 1].id) + 1
    }
    a.children.splice(at, 0, item)
    this.touch()
  },

  updateDocFormat(articleId, patch) {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a) return
    if (typeof patch.indent === 'boolean') a.docFormat.indent = patch.indent
    // 打字机模式永久开启：不再接受关闭（面板按键已移除）
    a.docFormat.typewriter = true
    if (FONT_SIZES.includes(patch.fontSize)) a.docFormat.fontSize = patch.fontSize
    this.touch()
  },

  // 时间轴文段定位：branchId 为 null 时定位主线 segments，否则定位对应分支的 segments
  segTarget(articleId, timelineId, branchId = null) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const tl = a?.children.find((c) => c.id === timelineId && c.type === 'timeline')
    if (!tl) return null
    if (branchId) {
      const b = tl.branches?.find((x) => x.id === branchId)
      return b ? { a, tl, segs: b.segments, branch: b } : null
    }
    return { a, tl, segs: tl.segments, branch: null }
  },

  addSegment(articleId, timelineId, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    if (!t) return null
    const seg = { id: uid(), time: '', event: '', desc: '', descHidden: false, docLinks: [], personLinks: [] }
    t.segs.push(seg)
    this.touch()
    return seg
  },

  updateSegment(articleId, timelineId, segmentId, patch, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    const seg = t?.segs.find((s) => s.id === segmentId)
    if (!seg) return
    if (typeof patch.time === 'string') seg.time = patch.time
    if (typeof patch.event === 'string') seg.event = patch.event
    if (typeof patch.desc === 'string') seg.desc = patch.desc
    if (typeof patch.descHidden === 'boolean') seg.descHidden = patch.descHidden
    this.touch()
  },

  removeSegment(articleId, timelineId, segmentId, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    if (!t) return
    const idx = t.segs.findIndex((s) => s.id === segmentId)
    if (idx >= 0) t.segs.splice(idx, 1)
    this.touch()
  },

  moveSegment(articleId, timelineId, from, to, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    if (!t || from === to) return
    if (from < 0 || from >= t.segs.length) return
    const [item] = t.segs.splice(from, 1)
    t.segs.splice(Math.max(0, Math.min(to, t.segs.length)), 0, item)
    this.touch()
  },

  // ---------- 分支并入主线 ----------
  // 拖移并入撤销栈：操作前快照整条时间轴（主线 + 分支），Ctrl+Z 回退到拖移之前的状态。
  // 仅栈式保留最近若干次，不落盘，应用重启后清空
  tlUndoStacks: new Map(),
  tlUndoOrder: [],

  pushTlUndo(articleId, timelineId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const tl = a?.children.find((c) => c.id === timelineId && c.type === 'timeline')
    if (!tl) return
    const key = articleId + ':' + timelineId
    if (!this.tlUndoStacks.has(key)) {
      this.tlUndoStacks.set(key, [])
      this.tlUndoOrder.push(key)
    }
    const stack = this.tlUndoStacks.get(key)
    stack.push(JSON.parse(JSON.stringify({ segments: tl.segments, branches: tl.branches || [] })))
    if (stack.length > 30) stack.shift()
  },

  undoLastTimelineMove() {
    while (this.tlUndoOrder.length) {
      const key = this.tlUndoOrder[this.tlUndoOrder.length - 1]
      const stack = this.tlUndoStacks.get(key)
      const snap = stack?.pop()
      if (!snap) {
        this.tlUndoOrder.pop()
        this.tlUndoStacks.delete(key)
        continue
      }
      const cut = key.indexOf(':')
      const articleId = key.slice(0, cut)
      const timelineId = key.slice(cut + 1)
      const a = this.data.articles.find((x) => x.id === articleId)
      const tl = a?.children.find((c) => c.id === timelineId && c.type === 'timeline')
      if (!tl) {
        this.tlUndoOrder.pop()
        this.tlUndoStacks.delete(key)
        continue
      }
      tl.segments = snap.segments
      tl.branches = snap.branches
      this.touch()
      return { articleId, timelineId }
    }
    return null
  },

  // 分支并入前置校验：分叉点已删除时禁止并入主线（用户规则：任何位置均不并入）
  branchForkLive(tl, branch) {
    return !!branch?.fromSegId && (tl.segments || []).some((s) => s.id === branch.fromSegId)
  },

  // 单文段移入主线：targetIndex 为主线插入位（null = 分叉点之后默认位）
  moveSegmentToMain(articleId, timelineId, branchId, segmentId, targetIndex = null) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const tl = a?.children.find((c) => c.id === timelineId && c.type === 'timeline')
    const b = tl?.branches?.find((x) => x.id === branchId)
    if (!tl || !b) return false
    if (!this.branchForkLive(tl, b)) return false
    const idx = b.segments.findIndex((s) => s.id === segmentId)
    if (idx < 0) return false
    this.pushTlUndo(articleId, timelineId)
    const [seg] = b.segments.splice(idx, 1)
    const at =
      targetIndex == null ? tl.segments.findIndex((s) => s.id === b.fromSegId) + 1 : Math.max(0, Math.min(targetIndex, tl.segments.length))
    tl.segments.splice(at, 0, seg)
    this.touch()
    return true
  },

  // 整条分支并入主线：按分支内原顺序插到分叉点之后；分支保留为空（灰态），可手动删除
  mergeBranchToMain(articleId, timelineId, branchId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const tl = a?.children.find((c) => c.id === timelineId && c.type === 'timeline')
    const b = tl?.branches?.find((x) => x.id === branchId)
    if (!tl || !b) return false
    if (!this.branchForkLive(tl, b)) return false
    if (!b.segments.length) return false
    this.pushTlUndo(articleId, timelineId)
    const forkIdx = tl.segments.findIndex((s) => s.id === b.fromSegId)
    const moved = b.segments.splice(0, b.segments.length)
    tl.segments.splice(forkIdx + 1, 0, ...moved)
    this.touch()
    return true
  },

  // 剧情推演分支：深拷贝主线分叉点之后的文段（不含分叉点本身）生成平级分支线。
  // 文段 id 全新、关联对象新建（docLinks 数组 / personLinks 条目均独立），与主线零共享引用；
  // 人物 / 章节 id 为共享引用，同一人物可跨主线与分支关联对比
  createBranch(articleId, timelineId, fromSegId) {
    const t = this.segTarget(articleId, timelineId)
    if (!t) return null
    const idx = t.segs.findIndex((s) => s.id === fromSegId)
    if (idx < 0) return null
    const copied = t.segs.slice(idx + 1).map((s) => ({
      ...s,
      id: uid(),
      docLinks: [...s.docLinks],
      personLinks: s.personLinks.map((pl) => ({ ...pl }))
    }))
    const branch = {
      id: uid(),
      title: `Branch ${(t.tl.branches?.length || 0) + 1}`,
      fromSegId,
      createdAt: Date.now(),
      segments: copied
    }
    ;(t.tl.branches ||= []).push(branch)
    this.touch()
    return branch
  },

  removeBranch(articleId, timelineId, branchId) {
    const t = this.segTarget(articleId, timelineId)
    if (!t) return
    const idx = (t.tl.branches || []).findIndex((b) => b.id === branchId)
    if (idx >= 0) t.tl.branches.splice(idx, 1)
    this.touch()
  },

  addDocLink(articleId, timelineId, segmentId, docId, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    const seg = t?.segs.find((s) => s.id === segmentId)
    if (!seg || seg.docLinks.includes(docId)) return
    seg.docLinks.push(docId)
    this.touch()
  },

  removeDocLink(articleId, timelineId, segmentId, index, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    const seg = t?.segs.find((s) => s.id === segmentId)
    if (!seg) return
    seg.docLinks.splice(index, 1)
    this.touch()
  },

  addPersonLink(articleId, timelineId, segmentId, relationsId, personId, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    const seg = t?.segs.find((s) => s.id === segmentId)
    if (!seg) return
    const exists = seg.personLinks.some((l) => l.relationsId === relationsId && (l.personId || null) === (personId || null))
    if (exists) return
    seg.personLinks.push({ relationsId, personId: personId || null })
    this.touch()
  },

  removePersonLink(articleId, timelineId, segmentId, index, branchId = null) {
    const t = this.segTarget(articleId, timelineId, branchId)
    const seg = t?.segs.find((s) => s.id === segmentId)
    if (!seg) return
    seg.personLinks.splice(index, 1)
    this.touch()
  },

  addPerson(articleId, relationsId, name) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel) return null
    // 同图谱人物名唯一兜底：与现有任一人物同名时拒绝创建（UI 已红框提示，此处防其他调用路径）
    if (name && rel.persons.some((x) => x.name === name)) return null
    const i = rel.persons.length
    const p = { id: uid(), name, note: '', bio: '', factionIds: [], factionId: null, x: 70 + (i % 7) * 78, y: 55 + Math.floor(i / 7) * 100 }
    rel.persons.push(p)
    this.touch()
    return p
  },

  updatePerson(articleId, relationsId, personId, patch) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    const p = rel?.persons.find((x) => x.id === personId)
    if (!p) return
    if (typeof patch.name === 'string') p.name = patch.name
    if (typeof patch.note === 'string') p.note = patch.note
    if (typeof patch.bio === 'string') p.bio = patch.bio
    if (Array.isArray(patch.factionIds)) {
      const valid = new Set(rel.factions.map((f) => f.id))
      p.factionIds = patch.factionIds.filter((fid) => valid.has(fid))
      p.factionId = p.factionIds[0] || null
    } else if (patch.factionId === null || typeof patch.factionId === 'string') {
      p.factionIds = patch.factionId ? [patch.factionId] : []
      p.factionId = patch.factionId
    }
    this.touch()
  },

  removePerson(articleId, relationsId, personId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel) return
    const idx = rel.persons.findIndex((p) => p.id === personId)
    if (idx < 0) return
    rel.persons.splice(idx, 1)
    rel.edges = rel.edges.filter((e) => e.from !== personId && e.to !== personId)
    cleanPersonReferences(a, personId)
    this.touch()
  },

  addFaction(articleId, relationsId, name) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel) return null
    // 同图谱阵营名唯一兜底：按生效名（空名默认「未命名阵营」）比对，重名拒绝创建
    const eff = name || '未命名阵营'
    if (rel.factions.some((x) => x.name === eff)) return null
    const f = {
      id: uid(),
      name: eff,
      desc: '',
      color: FACTION_COLORS[rel.factions.length % FACTION_COLORS.length]
    }
    rel.factions.push(f)
    this.touch()
    return f
  },

  updateFaction(articleId, relationsId, factionId, patch) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    const f = rel?.factions.find((x) => x.id === factionId)
    if (!f) return
    if (typeof patch.name === 'string') f.name = patch.name
    if (typeof patch.desc === 'string') f.desc = patch.desc
    if (FACTION_COLORS.includes(patch.color)) f.color = patch.color
    this.touch()
  },

  removeFaction(articleId, relationsId, factionId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel) return
    const idx = rel.factions.findIndex((f) => f.id === factionId)
    if (idx < 0) return
    rel.factions.splice(idx, 1)
    for (const p of rel.persons) {
      p.factionIds = p.factionIds.filter((fid) => fid !== factionId)
      p.factionId = p.factionIds[0] || null
    }
    this.touch()
  },

  addEdge(articleId, relationsId, fromId, toId, label) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel || fromId === toId) return
    const e = { id: uid(), from: fromId, to: toId, label, isHidden: false, secretNote: '', revealRef: null }
    rel.edges.push(e)
    this.touch()
    return e
  },

  // patch 合并更新：白名单字段（label / isHidden / secretNote / revealRef），其余键忽略。
  // revealRef 传非法结构（缺 tlId/segId）时置 null，保证数据一致性
  updateEdge(articleId, relationsId, edgeId, patch = {}) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    const e = rel?.edges.find((x) => x.id === edgeId)
    if (!e) return
    if (typeof patch.label === 'string') e.label = patch.label
    if (typeof patch.isHidden === 'boolean') e.isHidden = patch.isHidden
    if (typeof patch.secretNote === 'string') e.secretNote = patch.secretNote
    if (patch.revealRef !== undefined) {
      e.revealRef =
        patch.revealRef &&
        typeof patch.revealRef.tlId === 'string' &&
        typeof patch.revealRef.segId === 'string' &&
        patch.revealRef.tlId &&
        patch.revealRef.segId
          ? { tlId: patch.revealRef.tlId, segId: patch.revealRef.segId }
          : null
    }
    this.touch()
    return e
  },

  removeEdge(articleId, relationsId, edgeId) {
    const a = this.data.articles.find((x) => x.id === articleId)
    const rel = a?.children.find((c) => c.id === relationsId)
    if (!rel) return
    const idx = rel.edges.findIndex((e) => e.id === edgeId)
    if (idx >= 0) rel.edges.splice(idx, 1)
    this.touch()
  },

  focusChild(childId, personId = null, segId = null) {
    this.focus = { childId, personId, segId, ts: Date.now() }
    this.touch()
  },

  // 合并导入备份：仅修正备份涉及的内容——文章 / 灵感按备份版本覆盖（同 id）并补入备份独有的项，
  // 同 id 文章内的章节等子项目同样按 id 覆盖 / 补入；
  // 备份之外（导出后新增）的文章、灵感与子项目保持不变，统计与码字记录沿用当前数据；
  // keepIds：用户选择「保留现有」的同 id 时间轴 / 人物关系子项目，不按备份覆盖
  mergeBackup(raw, keepIds) {
    const incoming = normalize(raw)
    const keep = keepIds instanceof Set ? keepIds : new Set()
    const keepNew = (cur, inc) => {
      const incIds = new Set(inc.map((x) => x.id))
      return cur.filter((x) => !incIds.has(x.id))
    }
    const curAById = new Map(this.data.articles.map((x) => [x.id, x]))
    const articles = incoming.articles.map((inc) => {
      const cur = curAById.get(inc.id)
      if (!cur) return inc
      const incChildren = inc.children.filter(
        (c) => !((c.type === 'timeline' || c.type === 'relations') && keep.has(c.id))
      )
      return { ...inc, children: [...incChildren, ...keepNew(cur.children, incChildren)] }
    })
    articles.push(...keepNew(this.data.articles, incoming.articles))
    this.data = {
      ...this.data,
      articles,
      inspirations: [...incoming.inspirations, ...keepNew(this.data.inspirations, incoming.inspirations)]
    }
    saveNow()
    this.back()
  },

  // 导入人物关系：{ persons: [{name, note, bio, x, y, factions:[名称]}], edges: [{from,to,label}], title? }（名称均为文本）
  // persons 的 x/y 为导出时记录的画布坐标，导入时还原原有布局；旧文件无坐标则按网格排布
  // title 来自导出携带的图谱标题（SVG data-ws-title / CSV「图谱标题」列），空值回落默认「人物关系」
  importRelations(articleId, data, title = '') {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a) return null
    const child = {
      id: uid(),
      type: 'relations',
      title: (typeof title === 'string' ? title : '').trim() || '人物关系',
      persons: [],
      edges: [],
      factions: []
    }
    const factionByName = new Map()
    let fi = 0
    for (const p of data.persons) {
      for (const fname of p.factions) {
        if (!fname || factionByName.has(fname)) continue
        // SVG 导入时 fname 为色值占位（FACTION_COLORS 成员），还原阵营颜色并给出可改名占位名
        const isColor = FACTION_COLORS.includes(fname)
        const f = {
          id: uid(),
          name: isColor ? `阵营 ${fi + 1}` : fname,
          desc: '',
          color: isColor ? fname : FACTION_COLORS[fi++ % FACTION_COLORS.length]
        }
        child.factions.push(f)
        factionByName.set(fname, f.id)
      }
    }
    const personByName = new Map()
    let i = 0
    for (const p of data.persons) {
      if (!p.name || personByName.has(p.name)) continue
      const factionIds = p.factions.map((n) => factionByName.get(n)).filter(Boolean)
      const px = typeof p.x === 'number' && Number.isFinite(p.x) ? Math.round(p.x) : 70 + (i % 7) * 78
      const py = typeof p.y === 'number' && Number.isFinite(p.y) ? Math.round(p.y) : 55 + Math.floor(i / 7) * 100
      const person = {
        id: uid(),
        name: p.name,
        note: p.note || '',
        bio: p.bio || '',
        factionIds,
        factionId: factionIds[0] || null,
        x: px,
        y: py
      }
      child.persons.push(person)
      personByName.set(p.name, person.id)
      i++
    }
    for (const e of data.edges) {
      const from = personByName.get(e.from)
      const to = personByName.get(e.to)
      if (!from || !to || from === to) continue
      // 暗线状态 / 行内批注 / 揭示引用随导入还原；revealRef 结构校验由 normalize 兜底
      child.edges.push({
        id: uid(),
        from,
        to,
        label: e.label || '',
        isHidden: !!e.hidden,
        secretNote: e.secret || '',
        revealRef: e.revealRef || null
      })
    }
    a.children.push(child)
    a.updatedAt = Date.now()
    saveNow()
    return child
  },

  // 导入时间轴：[{ title, segments, branches? }]
  // segments 条目新版字段：docIds（章节 ID，导出时随「章节 ID」列 / SVG 元数据携带）、
  // personRefs（{relationsId, personId}，随 SVG 元数据携带）；旧版仅有 docs/persons 显示名
  importTimeline(articleId, groups, baseTitle = '时间轴') {
    const a = this.data.articles.find((x) => x.id === articleId)
    if (!a || !groups.length) return []
    const docs = a.children.filter((c) => c.type === 'doc')
    const docIds = new Set(docs.map((c) => c.id))
    const docByName = new Map(docs.map((c) => [c.title, c.id]))
    const relById = new Map(a.children.filter((c) => c.type === 'relations').map((c) => [c.id, c]))
    // 关联人物按关系图标题匹配：精确名之外兼容历史导出格式（带 / 不带「导入的」前缀），
    // 保证新旧备份导入时都能恢复时间轴与人物关系的原有关联
    const findRelations = (name) => {
      if (!name) return null
      const rels = a.children.filter((c) => c.type === 'relations')
      const plain = name.replace(/^导入的/, '')
      return (
        rels.find((c) => c.title === name) ||
        rels.find((c) => c.title === plain) ||
        rels.find((c) => '导入的' + c.title === name) ||
        null
      )
    }
    // 文段构建：章节优先按 ID 直接关联，ID 失效再按标题匹配兜底；
    // 人物优先按关系图/人物 ID 引用还原，全部失效时回退显示名匹配
    const buildSeg = (s) => {
      const seg = { id: uid(), time: s.time || '', event: s.event || '', desc: s.desc || '', docLinks: [], personLinks: [], descHidden: !!s.descHidden }
      const idList = Array.isArray(s.docIds) ? s.docIds : []
      const nameList = Array.isArray(s.docs) ? s.docs : []
      for (const id of idList) {
        if (docIds.has(id) && !seg.docLinks.includes(id)) seg.docLinks.push(id)
      }
      if (nameList.length) {
        for (const dt of nameList) {
          const id = docByName.get(dt)
          if (id && !seg.docLinks.includes(id)) seg.docLinks.push(id)
        }
      }
      const refs = Array.isArray(s.personRefs) ? s.personRefs : []
      let refUsed = false
      for (const ref of refs) {
        const rel = relById.get(ref?.relationsId)
        if (rel && (!ref.personId || rel.persons.some((p) => p.id === ref.personId))) {
          seg.personLinks.push({ relationsId: rel.id, personId: ref.personId || null })
          refUsed = true
        }
      }
      if (!refUsed) {
        for (const pd of s.persons || []) {
          // 兼容历史导出分隔符（「/」与「 · 」），按最先出现的分隔符拆分；
          // 人物名本身可包含「/」，取第一个分隔符之后的整段作为人物名
          const cutSlash = pd.indexOf('/')
          const cutDot = pd.indexOf('·')
          let relName = pd
          let personName = ''
          if (cutDot >= 0 && (cutSlash < 0 || cutDot < cutSlash)) {
            relName = pd.slice(0, cutDot).trim()
            personName = pd.slice(cutDot + 1).trim()
          } else if (cutSlash >= 0) {
            relName = pd.slice(0, cutSlash).trim()
            personName = pd.slice(cutSlash + 1).trim()
          }
          const rel = findRelations(relName)
          if (!rel) continue
          if (!personName) {
            seg.personLinks.push({ relationsId: rel.id, personId: null })
            continue
          }
          const p = rel.persons.find((x) => x.name === personName)
          if (p) seg.personLinks.push({ relationsId: rel.id, personId: p.id })
        }
      }
      return seg
    }
    const created = []
    for (const g of groups) {
      const title = groups.length === 1 && g.title === '时间轴' ? baseTitle : g.title
      const tl = { id: uid(), type: 'timeline', title, segments: [] }
      if (g.branches?.length) tl.branches = []
      for (const s of g.segments || []) tl.segments.push(buildSeg(s))
      for (const b of g.branches || []) {
        // 分叉点按主线序号重建：越界 / 非法序号 → 无分叉分支（数据保留，不可并入主线）
        const forkId = Number.isInteger(b.forkIndex) && b.forkIndex >= 0 ? tl.segments[b.forkIndex]?.id || null : null
        const branch = {
          id: uid(),
          title: b.title || 'Branch',
          fromSegId: forkId,
          createdAt: Date.now(),
          segments: (b.segments || []).map(buildSeg)
        }
        tl.branches.push(branch)
      }
      a.children.push(tl)
      created.push(tl)
    }
    a.updatedAt = Date.now()
    saveNow()
    return created
  }
})

// ---------- 码字统计（仅统计章节） ----------
function chapterTotalWords() {
  let total = 0
  for (const a of store.data.articles) {
    for (const c of a.children) {
      if (c.type === 'doc') total += countWords(c.content)
    }
  }
  return total
}

function trackWordDiff() {
  const stats = store.data.stats
  if (!stats) return
  const total = chapterTotalWords()
  stats.totalWordsSnapshot = total
  const today = dateKey()
  // 每日字数＝当日净增字数：首次写入时记录当日起点总量，之后实时覆盖为
  // 「当前总量 − 当日起点」，删除同步扣减，仅保留该时段最终完成的字数
  if (!stats.dayStart || stats.dayStart.date !== today) {
    stats.dayStart = { date: today, total }
  }
  const net = Math.max(0, total - stats.dayStart.total)
  if (net > 0 || stats.words[today] !== undefined) stats.words[today] = net
}

// 字数统计防抖：连续输入期间跳过逐键全量统计，停顿后统一结算一次，
// 避免长篇内容下每个按键都遍历全部章节造成文本框输入卡顿
let statTimer = null
function scheduleWordDiff() {
  clearTimeout(statTimer)
  statTimer = setTimeout(() => {
    if (store.ready) trackWordDiff()
  }, 500)
}

if (typeof window !== 'undefined') {
  // 非编辑器直改（标题、文段字段、复选框等 v-model 输入）统一走轻量保存调度：
  // 事件冒泡捕获，O(1) 重置定时器，无响应式遍历开销；章节正文内的输入同样经此入队
  const onDomChange = (e) => {
    const t = e.target
    if (!t || !t.matches?.('input, textarea, select, [contenteditable]')) return
    scheduleSave()
    if (t.closest?.('.col-body')) scheduleWordDiff()
  }
  document.addEventListener('input', onDomChange, true)
  document.addEventListener('change', onDomChange, true)

  // 每 5 秒结算一次码字时长：30 秒内有章节编辑输入则计入 5 秒；
  // 仅在章节编辑工作区打开时结算（currentArticleId 在返回主页时清空），
  // 离开编辑器后活跃窗口立即停止累计
  setInterval(() => {
    const stats = store.data.stats
    if (!stats) return
    if (store.currentArticleId && store._lastInput && Date.now() - store._lastInput < 30000) {
      const k = dateKey()
      stats.duration[k] = (stats.duration[k] || 0) + 5
    }
  }, 5000)

  // 章节编辑器输入 → 标记活跃（灵感编辑不计入）
  document.addEventListener('input', (e) => {
    if (e.target?.closest?.('.col-body .rich-editor')) store.markWritingActivity()
  })
}

// 退出兜底：主进程 before-quit 拦截退出后请求本进程做一次同步落盘。
// 无未保存内容（!pendingSave && !isSaving）时立即回复让主进程快速退出；
// 有脏数据则 storage.saveSync（sendSync 同步写盘）完成后回复，断电不丢本次会话内容
if (typeof window !== 'undefined' && window.electronAPI?.onFlushRequest) {
  let flushedAt = 0
  window.electronAPI.onFlushRequest(() => {
    clearTimeout(saveTimer)
    if (store.ready && (pendingSave || isSaving)) {
      try {
        storage.saveSync(JSON.parse(JSON.stringify(store.data)))
        flushedAt = Date.now()
      } catch (err) {
        console.error('[store] flush before quit failed:', err)
      }
    }
    window.electronAPI.flushDone()
  })

  // 关窗前同步保存：清掉防抖计时器，同步写盘完成后再退出，防止关窗丢字。
  // 退出兜底流程刚同步落盘过（2s 内）则跳过重复写盘
  window.addEventListener('beforeunload', () => {
    clearTimeout(saveTimer)
    if (Date.now() - flushedAt < 2000) return
    if (store.ready) storage.saveSync(JSON.parse(JSON.stringify(store.data)))
  })
} else if (typeof window !== 'undefined') {
  // 浏览器环境（无 electronAPI）：保留原有 beforeunload 兜底
  window.addEventListener('beforeunload', () => {
    clearTimeout(saveTimer)
    if (store.ready) storage.saveSync(JSON.parse(JSON.stringify(store.data)))
  })
}
