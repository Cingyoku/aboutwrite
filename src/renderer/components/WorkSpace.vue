<script setup>
import { ref, reactive, watch, nextTick, computed, onMounted, onBeforeUnmount } from 'vue'
import { store, countWords, FONT_SIZES } from '../store'
import { sanitizeHtml } from '../sanitize'
import {
  buildArticleRtf,
  saveFile,
  saveFiles,
  buildRelationsSvg,
  buildTimelineSvg,
  relationsToCsv,
  timelineToCsv,
  parseTableText,
  detectTableKind,
  parseRelationsTable,
  parseTimelineTable,
  parseRelationsSvg,
  parseTimelineSvg,
  exportChaptersPdf
} from '../export'
import DocPanel from './DocPanel.vue'
import RelationsPanel from './RelationsPanel.vue'
import TimelinePanel from './TimelinePanel.vue'
import { uiAlert } from '../dialog'

const article = computed(() => store.current)

const expanded = reactive(new Set())
const showContent = ref(false)

const cols = [
  { key: 'relations', type: 'relations', title: '人物关系', comp: RelationsPanel },
  { key: 'doc', type: 'doc', title: '章节', comp: DocPanel },
  { key: 'timeline', type: 'timeline', title: '时间轴', comp: TimelinePanel }
]

// 列宽使用弹性权重，默认 人物关系 : 章节 : 时间轴 = 1 : 2 : 1
const widths = reactive({ relations: 1, doc: 2, timeline: 1 })
// 面板状态：open 显示 / off 收起（工作区移除，靠边栏可还原）/ max 全屏
const status = reactive({ relations: 'open', doc: 'open', timeline: 'open' })

// 目录面板开关 + 当前在章节列展示的正文卡片（单卡片视图，由目录 / 新建 / 跳转选中）
const tocOpen = ref(false)
const tocDesc = ref(false)
const docActiveId = ref(null)
// 章节列头「导出」：打开 DocPanel 内嵌导出面板
const docExportOpen = ref(false)

const inspOpen = ref(false)
const inspViewId = ref(null)

const maximizedKey = computed(() => cols.find((c) => status[c.key] === 'max')?.key || null)

function colStyle(col) {
  if (maximizedKey.value === col.key) return { flex: '1 1 auto' }
  return { flex: `${widths[col.key]} 1 0%` }
}

function sepBefore(col) {
  if (maximizedKey.value || status[col.key] !== 'open') return false
  const idx = cols.findIndex((c) => c.key === col.key)
  for (let i = idx - 1; i >= 0; i--) {
    if (status[cols[i].key] === 'open') return true
    if (status[cols[i].key] === 'max') return false
  }
  return false
}

function sepDown(e, col) {
  const idx = cols.findIndex((c) => c.key === col.key)
  let leftKey = null
  for (let i = idx - 1; i >= 0; i--) {
    if (status[cols[i].key] === 'open') {
      leftKey = cols[i].key
      break
    }
  }
  if (!leftKey) return
  const leftEl = document.querySelector(`[data-col-key="${leftKey}"]`)
  if (!leftEl) return
  const startX = e.clientX
  const startW = leftEl.getBoundingClientRect().width
  const pxPerWeight = startW / widths[leftKey]
  const pair = widths[leftKey] + widths[col.key]
  // 280px 最小宽度换算成权重单位；保证上限不低于下限
  const minW = 280 / pxPerWeight
  const move = (ev) => {
    let w = (startW + ev.clientX - startX) / pxPerWeight
    w = Math.min(Math.max(w, minW), Math.max(pair - minW, minW))
    widths[leftKey] = Math.round(w * 100) / 100
    widths[col.key] = Math.round((pair - w) * 100) / 100
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  e.preventDefault()
}

function setStatus(key, val) {
  status[key] = val
}

function toggleCol(key) {
  status[key] = status[key] === 'open' ? 'off' : 'open'
}

function toggleInsp() {
  if (maximizedKey.value) return
  inspOpen.value = !inspOpen.value
  inspViewId.value = null
  if (inspOpen.value) tocOpen.value = false
}

// 目录浮动面板：汇总章节卡片，点选后在章节列打开对应正文卡片（面板保持打开，由用户手动关闭）
function toggleToc() {
  if (maximizedKey.value) return
  tocOpen.value = !tocOpen.value
  if (tocOpen.value) inspOpen.value = false
}

// tocDesc=true 时目录按逆序显示（一键切换）
const tocDocs = computed(() => {
  const docs = article.value?.children.filter((c) => c.type === 'doc') || []
  return tocDesc.value ? docs.slice().reverse() : docs
})

function pickDoc(id) {
  docActiveId.value = id
  expanded.add(id)
  scrollChild(id)
}

// ---------- 目录拖拽排序：章节顺序 = children 数组位置，拖拽重排章节（不动时间轴 / 关系图子项） ----------
const tocDrag = reactive({ id: null, overId: null, before: false })

function onTocDragStart(e, d) {
  tocDrag.id = d.id
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', d.id)
}

function onTocDragEnd() {
  tocDrag.id = null
  tocDrag.overId = null
  tocDrag.before = false
}

function onTocDragOver(e, d) {
  if (!tocDrag.id || tocDrag.id === d.id) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
  const rect = e.currentTarget.getBoundingClientRect()
  tocDrag.overId = d.id
  tocDrag.before = e.clientY < rect.top + rect.height / 2
}

function onTocDrop(e, d) {
  if (!tocDrag.id || tocDrag.id === d.id) {
    onTocDragEnd()
    return
  }
  e.preventDefault()
  e.stopPropagation()
  const { id: dragId, before: dispBefore } = tocDrag
  onTocDragEnd()
  const docs = article.value.children.filter((c) => c.type === 'doc')
  const di = docs.findIndex((x) => x.id === dragId)
  const ti = docs.findIndex((x) => x.id === d.id)
  if (di < 0 || ti < 0) return
  // 逆序显示时，指示器位于目标「前（显示）」＝ 真实顺序插到目标之后；
  // moveDoc 的 pos 为移除拖拽项后的章节序位（目标在剩余章节中的索引 ±1）
  const realBefore = tocDesc.value ? !dispBefore : dispBefore
  const tRem = ti - (di < ti ? 1 : 0)
  store.moveDoc(article.value.id, dragId, realBefore ? tRem : tRem + 1)
}

// 灵感只读预览：内容为富文本 HTML，渲染前必须消毒（备份导入等外部来源可能携带脚本）
function inspPreview(i) {
  return sanitizeHtml(i.content) || '（暂无内容，可在主页中编辑）'
}

function toggleIndent() {
  store.updateDocFormat(article.value.id, { indent: !article.value.docFormat.indent })
}

function setFontSize(s) {
  store.updateDocFormat(article.value.id, { fontSize: s })
}

// 选中文本的加粗 / 斜体（作用于章节富文本编辑器中的当前选区）
const boldOn = ref(false)
const italicOn = ref(false)

function updateFmtState() {
  try {
    const sel = document.getSelection()
    const inEditor = !!sel?.anchorNode?.parentElement?.closest?.('.rich-editor')
    boldOn.value = inEditor && document.queryCommandState('bold')
    italicOn.value = inEditor && document.queryCommandState('italic')
  } catch (err) {
    /* noop */
  }
}

onMounted(() => document.addEventListener('selectionchange', updateFmtState))
onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', updateFmtState)
  clearTimeout(totalWordsTimer)
})

function applyCmd(cmd) {
  const sel = document.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    uiAlert('请先在章节文本中选中要设置格式的内容')
    return
  }
  document.execCommand(cmd, false, null)
  updateFmtState()
}

// 章节总字数防抖统计：旧版为 computed，每次按键失效后立即对所有章节全文重新计数，
// 卡片越多 / 单章越长输入越卡。改为 800ms 防抖后集中结算一次，未改动章节走 countWords 缓存
const totalWords = ref(0)
let totalWordsTimer = null
function recountTotalWords() {
  totalWords.value =
    article.value?.children.filter((c) => c.type === 'doc').reduce((s, d) => s + countWords(d.content), 0) || 0
}
watch(
  () => article.value?.children.filter((c) => c.type === 'doc').map((d) => d.content),
  () => {
    clearTimeout(totalWordsTimer)
    totalWordsTimer = setTimeout(recountTotalWords, 800)
  },
  { immediate: true }
)

const showExport = ref(false)
const exportParts = reactive({ chapters: true, relations: true, timeline: true })
const exportFmt = reactive({ chapters: 'rtf', relations: 'svg', timeline: 'svg' })
const exporting = ref(false)
const anyExportPart = computed(() => exportParts.chapters || exportParts.relations || exportParts.timeline)

// 关系 / 时间轴按所选格式生成文件列表（每图 / 每轴一个文件）
function relationFiles(type, fmt) {
  const a = article.value
  const list = a.children.filter((c) => c.type === type)
  const label = type === 'relations' ? '人物关系' : '时间轴'
  if (!list.length) throw new Error(`暂无${label}可导出`)
  return list.map((c) => {
    const name = (c.title || label).replace(/[\\/:*?"<>|]/g, '_')
    if (fmt === 'csv') {
      return {
        name: `${name}.csv`,
        data: type === 'relations' ? relationsToCsv(c) : timelineToCsv(c, a),
        mime: 'text/csv;charset=utf-8'
      }
    }
    return {
      name: `${name}.svg`,
      data: type === 'relations' ? buildRelationsSvg(c) : buildTimelineSvg(c, a),
      mime: 'image/svg+xml'
    }
  })
}

async function doArticleExport() {
  const a = article.value
  const base = (a.title || '文章').replace(/[\\/:*?"<>|]/g, '_')
  exporting.value = true
  try {
    const files = []
    let pdfDone = false
    if (exportParts.chapters) {
      const docs = a.children.filter((c) => c.type === 'doc')
      if (!docs.length) throw new Error('暂无章节可导出')
      if (exportFmt.chapters === 'pdf') {
        await exportChaptersPdf(docs, `${base}-全书`, a.docFormat)
        pdfDone = true
      } else {
        files.push({
          name: `${base}-全书.rtf`,
          data: buildArticleRtf(a, { chapters: true, relations: false, timeline: false }),
          mime: 'application/rtf'
        })
      }
    }
    if (exportParts.relations) files.push(...relationFiles('relations', exportFmt.relations))
    if (exportParts.timeline) files.push(...relationFiles('timeline', exportFmt.timeline))
    if (files.length === 1) {
      await saveFile(files[0].name, files[0].data, files[0].mime)
    } else if (files.length > 1) {
      const res = await saveFiles(files)
      if (res?.saved && res.paths?.length) uiAlert(`已导出 ${res.paths.length} 个文件到：${res.folder}`)
    }
    showExport.value = false
  } catch (err) {
    uiAlert('导出失败：' + (err.message || err))
  } finally {
    exporting.value = false
  }
}

const creating = ref('')
const newTitle = ref('')

// ---------- 顶部导入（人物关系 / 时间轴文件 .csv / .svg，自动识别类型） ----------
function startImport() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.svg'
  input.onchange = () => {
    const file = input.files?.[0]
    input.value = ''
    handleImportFile(file)
  }
  input.click()
}

function handleImportFile(file) {
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const text = String(reader.result || '')
      if (/\.svg$/i.test(file.name)) {
        importSvg(text)
      } else {
        importCsv(text)
      }
    } catch (err) {
      uiAlert('导入失败：' + (err.message || err))
    }
  }
  reader.onerror = () => uiAlert('导入失败：无法读取文件')
  reader.readAsText(file, 'utf-8')
}

function scrollToChild(childId, message) {
  expanded.add(childId)
  scrollChild(childId)
  uiAlert(message)
}

function importSvg(text) {
  // 先按人物关系结构解析（节点圆 + 内外圈阵营色 + 名称），失败再按时间轴结构解析
  const rel = parseRelationsSvg(text)
  if (rel && rel.persons.length) {
    const child = store.importRelations(article.value.id, rel, rel.title)
    if (child) {
      // 暗线以虚线呈现但携带的暗线属性不可读时（旧版混合导出等），提示暗线信息将缺失
      const darkWarn = rel.darkMissing ? '；该文件暗线信息将显示为普通关系' : ''
      scrollToChild(child.id, `导入完成：${rel.persons.length} 个人物，${rel.edges.length} 条关系${darkWarn}`)
    }
    return
  }
  const groups = parseTimelineSvg(text)
  if (groups?.length && groups[0].segments.length) {
    const created = store.importTimeline(article.value.id, groups)
    const count = groups.reduce((n, g) => n + g.segments.length, 0)
    if (created.length) scrollToChild(created[0].id, `导入完成：${created.length} 个时间轴，${count} 个文段`)
    return
  }
  throw new Error('无法识别 SVG 内容（需要「写作台」导出的人物关系或时间轴 SVG）')
}

function importCsv(text) {
  const table = parseTableText(text)
  if (!table || !table.rows.length) throw new Error('文件中没有可识别的表格内容')
  const kind = detectTableKind(table.headers)
  if (kind !== 'relations' && kind !== 'timeline') {
    throw new Error('无法识别表格类型（需要人物关系或时间轴表头）')
  }
  if (kind === 'relations') {
    const data = parseRelationsTable(table)
    if (!data || !data.persons.length) throw new Error('未识别到人物（需要「人物名称」表头列）')
    const child = store.importRelations(article.value.id, data, data.title)
    if (child) scrollToChild(child.id, `导入完成：${data.persons.length} 个人物，${data.edges.length} 条关系`)
  } else {
    const groups = parseTimelineTable(table)
    if (!groups.length) throw new Error('未识别到文段（需要「事件」表头列）')
    const created = store.importTimeline(article.value.id, groups)
    if (created.length) {
      const count = groups.reduce((n, g) => n + g.segments.length, 0)
      scrollToChild(created[0].id, `导入完成：${created.length} 个时间轴，${count} 个文段`)
    }
  }
}

function startCreate(type) {
  creating.value = type
  newTitle.value = ''
}

// 人物关系：点击新建直接创建（默认标题「人物关系」，标题在卡片内修改、不可为空），随后在卡片内直接添加人物、阵营
function directCreateRelations() {
  const child = store.addChild(article.value.id, 'relations', '')
  if (!child) return
  expanded.add(child.id)
  scrollChild(child.id)
}

// 时间轴：点击列头新建直接向现有时间轴追加文段；没有时间轴时先创建一个
function headCreateTimeline() {
  const tls = article.value.children.filter((c) => c.type === 'timeline')
  let tl = tls[tls.length - 1]
  if (!tl) {
    tl = store.addChild(article.value.id, 'timeline', '')
    if (!tl) return
  }
  expanded.add(tl.id)
  scrollChild(tl.id)
  store.segFocus = { tlId: tl.id, ts: Date.now() }
}

function headCreate(col) {
  if (col.type === 'doc') {
    creating.value === 'doc' ? cancelCreate() : startCreate('doc')
  } else if (col.type === 'relations') {
    directCreateRelations()
  } else {
    headCreateTimeline()
  }
}

// 章节默认名的中文数字序号：一、二、……十、十一、……支持到 9999
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
function cnNumeral(n) {
  if (!Number.isInteger(n) || n <= 0) return '一'
  if (n < 10) return CN_DIGITS[n]
  if (n < 20) return '十' + (n % 10 ? CN_DIGITS[n % 10] : '')
  if (n < 100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : '')
  const th = Math.floor(n / 1000)
  const h = Math.floor((n % 1000) / 100)
  const t = Math.floor((n % 100) / 10)
  const o = n % 10
  const parts = []
  if (th) parts.push(CN_DIGITS[th], '千')
  if (h) parts.push(CN_DIGITS[h], '百')
  else if (th && (t || o)) parts.push('零')
  if (t) parts.push(CN_DIGITS[t], '十')
  else if (h && o) parts.push('零')
  if (o) parts.push(CN_DIGITS[o])
  return parts.join('')
}

function confirmCreate(type) {
  const col = cols.find((c) => c.type === type)
  let t = newTitle.value.trim()
  if (!t && type === 'doc') {
    // 章节创建时默认按自然序号的中文数字命名（一、二、三……），用户可手动改名
    t = cnNumeral(article.value.children.filter((c) => c.type === 'doc').length + 1)
  } else if (!t) {
    t = col.title
  }
  const child = store.addChild(article.value.id, type, t)
  creating.value = ''
  newTitle.value = ''
  if (child) {
    expanded.add(child.id)
    if (type === 'doc') {
      // 新建章节直接在章节列打开
      docActiveId.value = child.id
    }
    scrollChild(child.id)
  }
}

function cancelCreate() {
  creating.value = ''
  newTitle.value = ''
}

function countOf(type) {
  return article.value.children.filter((c) => c.type === type).length
}

function scrollChild(childId) {
  nextTick(() => {
    const el = document.querySelector(`[data-child-id="${childId}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

function fmtDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

watch(
  () => store.focus,
  (f) => {
    if (!f || !article.value) return
    expanded.add(f.childId)
    // 时间轴关联章节等跳转指向章节时，单卡片视图需同步切换展示的正文卡片
    const fChild = article.value.children.find((c) => c.id === f.childId)
    if (fChild?.type === 'doc') docActiveId.value = f.childId
    nextTick(() => {
      // 指定了文段时定位到具体条目并短暂高亮，否则定位到子项目卡片
      const el = f.segId
        ? document.querySelector(`[data-seg-id="${f.segId}"]`)
        : document.querySelector(`[data-child-id="${f.childId}"]`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      if (f.segId && el) {
        el.classList.add('seg-flash')
        setTimeout(() => el.classList.remove('seg-flash'), 1800)
      }
    })
  }
)

// 切换文章时重置目录与单卡片选中状态，避免残留指向不存在章节的引用
watch(
  () => article.value?.id,
  () => {
    docActiveId.value = null
    tocOpen.value = false
    tocDesc.value = false
  }
)
</script>

<template>
  <div v-if="article" class="ws-root" style="display: flex; flex-direction: column; flex: 1; min-height: 0">
    <div class="ws-head">
      <input
        class="ws-title"
        v-model="article.title"
        placeholder="文章标题"
        @input="article.updatedAt = Date.now()"
      />
      <span class="word-total" title="全部章节字数合计">章节总字数：{{ totalWords }}</span>
      <button class="btn small" @click="showContent = !showContent">{{ showContent ? '收起大纲' : '大纲' }}</button>
      <button class="btn small" title="导入人物关系或时间轴文件（.csv / .svg，自动识别类型）" @click="startImport()">导入</button>
      <button class="btn small" @click="showExport = !showExport">导出</button>
      <button class="btn small" title="返回文章列表主页" @click="store.back()">返回主页</button>
    </div>

    <div v-if="showContent" class="ws-content">
      <textarea v-model="article.content" placeholder="文章大纲（母任务内容）..." @input="article.updatedAt = Date.now()"></textarea>
    </div>

    <div v-if="showExport" class="ws-export">
      <span class="exp-title">导出文章内容：</span>
      <label class="exp-opt">
        <input type="checkbox" v-model="exportParts.chapters" /> 章节全部内容（合并为一个文档）
        <select v-model="exportFmt.chapters">
          <option value="rtf">.rtf</option>
          <option value="pdf">.pdf</option>
        </select>
      </label>
      <label class="exp-opt">
        <input type="checkbox" v-model="exportParts.relations" /> 人物关系
        <select v-model="exportFmt.relations">
          <option value="svg">.svg</option>
          <option value="csv">.csv</option>
        </select>
      </label>
      <label class="exp-opt">
        <input type="checkbox" v-model="exportParts.timeline" /> 时间轴
        <select v-model="exportFmt.timeline">
          <option value="svg">.svg</option>
          <option value="csv">.csv</option>
        </select>
      </label>
      <button class="btn small primary" :disabled="exporting || !anyExportPart" @click="doArticleExport">
        {{ exporting ? '导出中...' : '确认导出' }}
      </button>
    </div>

    <div class="ws-main">
      <aside class="side-bar">
        <span class="side-label">面板</span>
        <button
          class="side-item"
          :class="{ on: inspOpen }"
          :disabled="!!maximizedKey"
          :title="maximizedKey ? '还原全屏后可查看灵感' : '查看我的灵感'"
          @click="toggleInsp"
        >
          <span class="side-dot"></span>灵感
        </button>
        <button class="side-item" :class="{ on: status.doc !== 'off' }" @click="toggleCol('doc')">
          <span class="side-dot"></span>章节
        </button>
        <button class="side-item" :class="{ on: status.relations !== 'off' }" @click="toggleCol('relations')">
          <span class="side-dot"></span>人物关系
        </button>
        <button class="side-item" :class="{ on: status.timeline !== 'off' }" @click="toggleCol('timeline')">
          <span class="side-dot"></span>时间轴
        </button>
        <button
          class="side-item"
          :class="{ on: tocOpen }"
          :disabled="!!maximizedKey"
          :title="maximizedKey ? '还原全屏后可查看目录' : '查看章节目录'"
          @click="toggleToc"
        >
          <span class="side-dot"></span>目录
        </button>

        <div class="side-sep"></div>
        <span class="side-label">文本格式</span>
        <button class="side-item" :class="{ on: article.docFormat.indent }" @click="toggleIndent">
          首行缩进
        </button>
        <button
          class="side-item"
          :class="{ on: boldOn }"
          title="对章节中选中的内容加粗"
          @mousedown.prevent
          @click="applyCmd('bold')"
        >
          加粗
        </button>
        <button
          class="side-item"
          :class="{ on: italicOn }"
          title="对章节中选中的内容斜体"
          @mousedown.prevent
          @click="applyCmd('italic')"
        >
          斜体
        </button>
        <span class="side-label">字号</span>
        <button
          v-for="s in FONT_SIZES"
          :key="s"
          class="side-item size"
          :class="{ on: article.docFormat.fontSize === s }"
          @click="setFontSize(s)"
        >
          {{ s }} 号
        </button>
      </aside>

      <div class="ws-body">
        <template v-for="col in cols" :key="col.key">
          <div
            v-if="status[col.key] === 'open' && sepBefore(col)"
            class="col-sep"
            @pointerdown="sepDown($event, col)"
          ></div>

          <section
            v-if="status[col.key] !== 'off'"
            v-show="!maximizedKey || maximizedKey === col.key"
            class="col"
            :class="{ maxed: maximizedKey === col.key }"
            :data-col-key="col.key"
            :style="colStyle(col)"
          >
            <div class="col-head">
              <span class="col-title">{{ col.title }}<span class="count">{{ countOf(col.type) }}</span></span>
              <span class="col-tools">
                <template v-if="maximizedKey === col.key">
                  <button class="btn tiny" @click="setStatus(col.key, 'open')">还原</button>
                </template>
                <template v-else>
                  <button
                    v-if="col.key !== 'doc' && col.key !== 'relations'"
                    class="icon-btn"
                    title="收起（左侧靠边栏可还原）"
                    @click="setStatus(col.key, 'off')"
                  >—</button>
                  <button
                    v-if="col.key !== 'doc'"
                    class="icon-btn"
                    title="全屏"
                    @click="setStatus(col.key, 'max')"
                  >□</button>
                </template>
              </span>
              <button
                v-if="col.key === 'doc' && maximizedKey !== col.key"
                class="btn small"
                title="导出章节内容（全部 / 指定文本窗口，.md / .rtf / .png）"
                @click="docExportOpen = !docExportOpen"
              >
                导出
              </button>
              <button
                v-if="col.key === 'relations' && maximizedKey !== col.key"
                class="btn small"
                title="将所有人物移动到视野中央"
                @click="store.relFitTick++"
              >
                居中视图
              </button>
              <button
                v-if="maximizedKey !== col.key"
                class="btn small"
                @click="headCreate(col)"
              >
                {{ creating === col.type ? '取消' : '+ 新建' }}
              </button>
            </div>

            <div v-if="creating === col.type" class="create-form">
              <input
                v-model="newTitle"
                :placeholder="`输入${col.title}标题（留空则用默认名）`"
                @keyup.enter="confirmCreate(col.type)"
              />
              <button class="btn small primary" @click="confirmCreate(col.type)">确定</button>
            </div>

            <div class="col-body">
              <component
                :is="col.comp"
                :article="article"
                :expanded="expanded"
                :active-doc-id="col.key === 'doc' ? docActiveId : undefined"
                :export-open="col.key === 'doc' ? docExportOpen : undefined"
                @close-export="docExportOpen = false"
                @close-doc="docActiveId = null"
                @pick-doc="pickDoc"
              />
              <div v-if="countOf(col.type) === 0" class="col-empty">暂无{{ col.title }}</div>
            </div>
          </section>
        </template>
      </div>

      <div v-if="inspOpen && !maximizedKey" class="insp-float">
        <div class="float-head">
          <span class="float-title">我的灵感<span class="count">{{ store.data.inspirations.length }}</span></span>
          <button class="icon-btn" title="关闭灵感面板" @click="toggleInsp">✕</button>
        </div>
        <div class="float-body">
          <div v-if="store.data.inspirations.length === 0" class="float-empty">
            还没有灵感。回到主页「我的灵感」即可创建，创建后会在这里显示。
          </div>
          <div
            v-for="i in store.data.inspirations"
            :key="i.id"
            class="float-item"
            :class="{ open: inspViewId === i.id }"
          >
            <div class="fi-head" @click="inspViewId = inspViewId === i.id ? null : i.id">
              <span class="fi-title">{{ i.title || '（未命名灵感）' }}</span>
              <span class="fi-meta">{{ fmtDate(i.updatedAt) }}</span>
            </div>
            <div v-if="inspViewId === i.id" class="fi-content" v-html="inspPreview(i)"></div> <!-- nosemgrep: avoid-v-html -->
          </div>
        </div>
        <div class="float-foot">内容为只读预览，编辑请回到主页「我的灵感」。</div>
      </div>

      <!-- 目录浮动面板：汇总章节卡片；「↑↓」一键切换正序 / 逆序显示；条目可拖拽调整章节顺序 -->
      <div v-if="tocOpen && !maximizedKey" class="insp-float">
        <div class="float-head">
          <span class="float-title">目录<span class="count">{{ tocDocs.length }}</span></span>
          <button
            class="btn tiny"
            :class="{ primary: tocDesc }"
            :title="tocDesc ? '当前逆序，点击恢复正序' : '当前正序，点击切换逆序'"
            @click="tocDesc = !tocDesc"
          >
            ↑↓
          </button>
          <button class="icon-btn" title="关闭目录" @click="toggleToc">✕</button>
        </div>
        <div class="float-body">
          <div v-if="tocDocs.length === 0" class="float-empty">
            还没有章节。在「章节」列点击「+ 新建」创建后，这里会汇总显示。
          </div>
          <div
            v-for="d in tocDocs"
            :key="d.id"
            class="toc-item"
            :class="{
              on: docActiveId === d.id,
              dragging: tocDrag.id === d.id,
              'drop-before': tocDrag.overId === d.id && tocDrag.before,
              'drop-after': tocDrag.overId === d.id && !tocDrag.before
            }"
            draggable="true"
            title="点击打开章节；按住拖动可调整章节顺序"
            @click="pickDoc(d.id)"
            @dragstart="onTocDragStart($event, d)"
            @dragend="onTocDragEnd"
            @dragover="onTocDragOver($event, d)"
            @drop="onTocDrop($event, d)"
          >
            <span class="toc-title">{{ d.title || '（未命名）' }}</span>
            <span class="word-badge" :title="`当前章节字数：${countWords(d.content)}`">{{ countWords(d.content) }} 字</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
