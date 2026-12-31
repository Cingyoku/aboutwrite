<script setup>
import { ref, reactive, computed, watch, nextTick, onMounted } from 'vue'
import { store, FACTION_COLORS } from '../store'
import { uiConfirm } from '../dialog'

const props = defineProps({
  article: { type: Object, required: true },
  rel: { type: Object, required: true }
})

const selectedPerson = ref(null)
const selectedEdge = ref(null)
const relFrom = ref(null)
const relTo = ref(null)
const edgeLabel = ref('')
const personEditing = ref(false)
const pDraft = reactive({ name: '', note: '', bio: '', factionIds: [] })
const newName = ref('')
const editLabel = ref('')
const draggingId = ref(null)

// ---------- 暗线管理状态 ----------
// 画布级「显示隐藏线」会话开关：只影响渲染，不写数据
const showHiddenLines = ref(true)
// 边编辑框草稿：暗线勾选 / 内部批注 / 公开节点绑定（时间轴 + 条目）
const editHidden = ref(false)
const editSecret = ref('')
const editRevealTl = ref('')
const editRevealSeg = ref('')
// 面板中展开批注输入框的边 id（null = 全部收起）
const noteEditingEdgeId = ref(null)

const factionView = ref(null)
const factionEditing = ref(false)
const fDraft = reactive({ name: '', desc: '', color: FACTION_COLORS[0] })
const newFactionName = ref('')

const draggingPerson = ref(null)
const dropFactionId = ref(null)

const R = 22
const EDGE_STEP = 18
const LABEL_GAP = 11

const pan = reactive({ x: 0, y: 0 })
const panning = ref(false)
let panStart = null
const zoom = ref(1)

const viewBox = computed(() => `${pan.x} ${pan.y} ${600 * zoom.value} ${400 * zoom.value}`)

// 滚轮缩放：以指针下的世界坐标为锚点，缩放前后该点保持不动
function onWheel(e) {
  const svg = e.currentTarget
  const m = svg.getScreenCTM()
  if (!m) return
  const pt = svg.createSVGPoint()
  pt.x = e.clientX
  pt.y = e.clientY
  const world = pt.matrixTransform(m.inverse())
  const old = zoom.value
  // zoom 数值是 viewBox 缩放系数（数值越大视野越大、内容越小）：
  // 上滚（deltaY<0）→ 系数变小 → 视野收窄 → 内容放大；下滚 → 内容缩小（zoom out）
  const next = Math.min(3, Math.max(0.4, old * (e.deltaY > 0 ? 1.1 : 0.9)))
  if (next === old) return
  zoom.value = next
  pan.x = world.x - (world.x - pan.x) * (next / old)
  pan.y = world.y - (world.y - pan.y) * (next / old)
}

function personById(id) {
  return props.rel.persons.find((p) => p.id === id)
}

function personNameOf(id) {
  return personById(id)?.name || '（未命名）'
}

function factionById(id) {
  return props.rel.factions.find((f) => f.id === id)
}

function factionsOf(p) {
  if (!p) return []
  return (p.factionIds || (p.factionId ? [p.factionId] : []))
    .map((id) => factionById(id))
    .filter(Boolean)
}

function factionOf(p) {
  return factionsOf(p)[0] || null
}

function factionColor(p) {
  return factionOf(p)?.color || ''
}

// 第二阵营：人物节点内圈颜色
function innerFactionColor(p) {
  return factionsOf(p)[1]?.color || ''
}

// 当前选中阵营的成员（按画布人物顺序）
const factionMembers = computed(() => {
  if (!factionView.value) return []
  return props.rel.persons.filter((p) => factionsOf(p).some((f) => f.id === factionView.value))
})

// ---------- 人物搜索：完全同名 > 名称前缀 > 包含，同级别保持画布人物顺序 ----------
const searchName = ref('')
// 下拉仅聚焦时展开：点击候选项用 mousedown.prevent 抢在失焦前处理
const searchOpen = ref(false)
const searchMatches = computed(() => {
  const q = searchName.value.trim().toLowerCase()
  if (!q) return []
  const rank = (n) => (n === q ? 0 : n.startsWith(q) ? 1 : 2)
  return props.rel.persons
    .filter((p) => (p.name || '').toLowerCase().includes(q))
    .sort((a, b) => rank((a.name || '').toLowerCase()) - rank((b.name || '').toLowerCase()))
})
const shownMatches = computed(() => searchMatches.value.slice(0, 8))

function onSearchJump(p) {
  jumpToPerson(p.id)
  searchName.value = ''
}

function onSearchEnter() {
  if (shownMatches.value.length) onSearchJump(shownMatches.value[0])
}

// 画布平移使人物节点居中可见（视图宽高与 viewBox 保持同一套 600x400 基准）
function centerOnPerson(pid) {
  const p = personById(pid)
  if (!p) return
  pan.x = p.x - (600 * zoom.value) / 2
  pan.y = p.y - (400 * zoom.value) / 2
}

// 画布内跳转到人物节点：与时间轴「关联人物」点击一致走 store.focusChild（定位卡片），
// 平移视图使节点居中并打开人物信息浮窗
function jumpToPerson(pid) {
  const p = personById(pid)
  if (!p) return
  relFrom.value = null
  relTo.value = null
  selectedEdge.value = null
  personEditing.value = false
  factionEditing.value = false
  selectedPerson.value = pid
  centerOnPerson(pid)
  store.focusChild(props.rel.id, pid)
}

// 外部跳转（时间轴「关联人物」等 store.focusChild 指向本关系图的人物）同步为本地选中：
// 高亮跟随选中内容——之后点击空白处 / 其他人物或关系时，高亮随选中状态消失或移动
watch(
  () => store.focus,
  (f) => {
    if (!f || f.childId !== props.rel.id || !f.personId) return
    relFrom.value = null
    relTo.value = null
    selectedEdge.value = null
    personEditing.value = false
    factionEditing.value = false
    // 外部链路跳转同样清空摘要跳转来源，防止残留高亮
    originPersonId.value = null
    selectedPerson.value = f.personId
    centerOnPerson(f.personId)
  }
)

function posOf(id) {
  const p = personById(id)
  return p ? { x: p.x, y: p.y } : { x: 0, y: 0 }
}

function lineTrim(off, dist) {
  const o2 = off * off
  return o2 >= dist * dist ? 0 : Math.sqrt(dist * dist - o2)
}

const edgeLayout = computed(() => {
  const groups = new Map()
  for (const e of props.rel.edges) {
    const key = [e.from, e.to].sort().join('|')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(e.id)
  }
  const m = new Map()
  for (const ids of groups.values()) {
    ids.forEach((id, i) => m.set(id, { index: i, count: ids.length }))
  }
  return m
})

const edgePaths = computed(() =>
  props.rel.edges.map((e) => {
    const lay = edgeLayout.value.get(e.id) || { index: 0, count: 1 }
    const off = lay.count > 1 ? (lay.index - (lay.count - 1) / 2) * EDGE_STEP : 0
    // 统一按规范方向（id 较小端 -> 较大端）计算几何，保证同一对人物的多条线在共享坐标系中等距偏移；
    // 反向关系线若各自计算，垂直向量会翻转导致偏移落在同一侧而完全重叠
    const forward = String(e.from) <= String(e.to)
    const tail = posOf(forward ? e.from : e.to)
    const head = posOf(forward ? e.to : e.from)
    const dx = head.x - tail.x
    const dy = head.y - tail.y
    const len = Math.hypot(dx, dy) || 1
    const ux = dx / len
    const uy = dy / len
    const px = -uy
    const py = ux
    const tA = lineTrim(off, R + 3)
    const tB = lineTrim(off, R + 7)
    const near = { x: tail.x + ux * tA + px * off, y: tail.y + uy * tA + py * off }
    const far = { x: head.x - ux * tB + px * off, y: head.y - uy * tB + py * off }
    const a = forward ? near : far
    const b = forward ? far : near
    const d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`
    const mid = { x: (near.x + far.x) / 2, y: (near.y + far.y) / 2 }
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI
    if (ang > 90) ang -= 180
    if (ang < -90) ang += 180
    const rad = (ang * Math.PI) / 180
    // 文字直立的"上方"向量与规范偏移方向的符号关系随规范方向翻转，先换算成可视高度再外推到线条外侧
    const out = dx >= 0 ? -1 : 1
    const side = off * out >= 0 ? 1 : -1
    const label = {
      x: mid.x + Math.sin(rad) * LABEL_GAP * side,
      y: mid.y - Math.cos(rad) * LABEL_GAP * side
    }
    return { e, d, label, ang }
  })
)

// 画布可见边 + 选中变暗标记：显示隐藏线开关关闭时整体过滤暗线；
// 选中人物后，非其发起（from ≠ 本人）的边标记 dim（含指向本人的线，与人物摘要单向口径一致）；
// 暗线边计入发起关联，作者始终可见其连线
const visibleEdgePaths = computed(() => {
  const pid = selectedPerson.value
  return edgePaths.value
    .filter((item) => showHiddenLines.value || !item.e.isHidden)
    .map((item) => ({ ...item, dim: pid ? item.e.from !== pid : false }))
})

// 选中人物时需变暗的人物节点集合：非其发起连线对端的人物；开关关闭的暗线边不计入发起关联，
// 与画布实际渲染的内容保持一致（看不见的线不产生视觉关联）
const dimPersonIds = computed(() => {
  const pid = selectedPerson.value
  if (!pid) return new Set()
  const related = new Set([pid])
  for (const e of props.rel.edges) {
    if (e.isHidden && !showHiddenLines.value) continue
    if (e.from === pid) related.add(e.to)
  }
  return new Set(props.rel.persons.filter((p) => !related.has(p.id)).map((p) => p.id))
})

// 公开节点绑定候选：当前文章内全部时间轴与其条目
const timelineChildren = computed(() => props.article.children.filter((c) => c.type === 'timeline'))
const revealSegOptions = computed(() => {
  const tl = timelineChildren.value.find((c) => c.id === editRevealTl.value)
  return tl ? tl.segments : []
})

// ---------- 同图谱重名检测：人物 / 阵营名唯一（比对去首尾空格，与存储口径一致） ----------
// 新建输入撞重名：输入框红边框 + 下方红色小字提示 + 添加按钮禁用
const newNameDup = computed(() => {
  const n = newName.value.trim()
  return !!n && props.rel.persons.some((p) => p.name === n)
})

function addPerson() {
  const name = newName.value.trim()
  if (!name || newNameDup.value) return
  const p = store.addPerson(props.article.id, props.rel.id, name)
  newName.value = ''
  if (p) {
    selectedPerson.value = p.id
    selectedEdge.value = null
    personEditing.value = false
    originPersonId.value = null
  }
}

const newFactionDup = computed(() => {
  const n = newFactionName.value.trim()
  return !!n && props.rel.factions.some((f) => f.name === n)
})

function addFaction() {
  if (newFactionDup.value) return
  const f = store.addFaction(props.article.id, props.rel.id, newFactionName.value.trim())
  newFactionName.value = ''
  if (f) {
    factionView.value = f.id
    factionEditing.value = false
  }
}

// 列头「居中视图」按钮触发：所有关系图画布统一重新居中
watch(
  () => store.relFitTick,
  () => fitView()
)

// 面板展开（组件挂载）时默认居中
onMounted(() => fitView())

function nodeDown(e, p) {
  commitEditingDrafts()
  selectedEdge.value = null
  factionView.value = null
  factionEditing.value = false
  if (relFrom.value && relFrom.value !== p.id) {
    relTo.value = p.id
    edgeLabel.value = ''
    draggingId.value = null
    // 进入连线模式同样清空摘要跳转来源
    originPersonId.value = null
    return
  }
  if (relFrom.value && relFrom.value === p.id) {
    relFrom.value = null
    selectedPerson.value = null
  } else {
    selectedPerson.value = p.id
    relFrom.value = p.id
    personEditing.value = false
    // 直接点击画布节点属于非摘要链路：清空摘要跳转来源，防止残留高亮
    originPersonId.value = null
  }
  draggingId.value = p.id
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
}

function nodeMove(e, p) {
  if (draggingId.value !== p.id) return
  const svg = e.currentTarget.closest('svg')
  if (!svg) return
  const pt = svg.createSVGPoint()
  pt.x = e.clientX
  pt.y = e.clientY
  const m = svg.getScreenCTM()
  if (!m) return
  const pos = pt.matrixTransform(m.inverse())
  p.x = Math.round(pos.x)
  p.y = Math.round(pos.y)
}

function nodeUp() {
  if (draggingId.value) store.touch()
  draggingId.value = null
}

function canvasDown(e) {
  commitEditingDrafts()
  clearSel()
  panning.value = true
  panStart = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
}

function canvasMove(e) {
  if (!panning.value || !panStart) return
  const svg = e.currentTarget
  const m = svg.getScreenCTM()
  if (!m || !m.a) return
  pan.x = panStart.px - (e.clientX - panStart.x) / m.a
  pan.y = panStart.py - (e.clientY - panStart.y) / m.a
}

function canvasUp() {
  panning.value = false
  panStart = null
}

function fitView() {
  zoom.value = 1
  const list = props.rel.persons
  if (!list.length) {
    pan.x = 0
    pan.y = 0
    return
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of list) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  pan.x = (minX + maxX) / 2 - 300
  pan.y = (minY + maxY) / 2 - 200
}

function startEditPerson(p) {
  // 人物可能已被其他链路删除（浮窗残留期间）：空引用直接忽略，防止读取属性白屏
  if (!p) return
  personEditing.value = true
  pDraft.name = p.name
  pDraft.note = p.note
  pDraft.bio = p.bio || ''
  pDraft.factionIds = [...(p.factionIds || (p.factionId ? [p.factionId] : []))]
  selectedPerson.value = p.id
  selectedEdge.value = null
  originPersonId.value = null
}

// 编辑人物改名撞重名（排除自身：改回原名不算重名）：红框提示 + 保存按钮禁用
const pDraftNameDup = computed(() => {
  const n = pDraft.name.trim()
  const pid = selectedPerson.value
  return !!n && !!pid && props.rel.persons.some((p) => p.id !== pid && p.name === n)
})

// 保存人物草稿：撞重名时——手动保存（按钮 / 回车）直接拦截，面板保持打开由红框提示；
// 自动提交（commitEditingDrafts，切换选中前落库）放弃改名、其余字段照常保存，避免小传等编辑丢失
function savePerson(auto = false) {
  const p = personById(selectedPerson.value)
  if (p) {
    if (pDraftNameDup.value) {
      if (!auto) return
      store.updatePerson(props.article.id, props.rel.id, p.id, {
        note: pDraft.note.trim(),
        bio: pDraft.bio,
        factionIds: [...pDraft.factionIds]
      })
    } else {
      store.updatePerson(props.article.id, props.rel.id, p.id, {
        name: pDraft.name.trim(),
        note: pDraft.note.trim(),
        bio: pDraft.bio,
        factionIds: [...pDraft.factionIds]
      })
    }
  }
  personEditing.value = false
}

async function removePersonSel() {
  const p = personById(selectedPerson.value)
  if (!p) return
  if (!(await uiConfirm(`删除人物「${p.name}」及其全部关系？相关时间轴关联将一并解除。`, { danger: true }))) return
  store.removePerson(props.article.id, props.rel.id, p.id)
  clearSel()
}

function selectFaction(f) {
  commitEditingDrafts()
  personEditing.value = false
  if (factionView.value === f.id) {
    factionView.value = null
  } else {
    factionView.value = f.id
    factionEditing.value = false
  }
}

function startEditFaction(f) {
  factionEditing.value = true
  fDraft.name = f.name
  fDraft.desc = f.desc || ''
  fDraft.color = f.color
}

// 编辑阵营改名撞重名（排除自身）：与人物编辑同规则
const fDraftNameDup = computed(() => {
  const n = fDraft.name.trim()
  const fid = factionView.value
  return !!n && !!fid && props.rel.factions.some((f) => f.id !== fid && f.name === n)
})

// 保存阵营草稿：撞重名时手动保存拦截、自动提交放弃改名（同 savePerson）
function saveFaction(auto = false) {
  const f = factionById(factionView.value)
  if (f) {
    if (fDraftNameDup.value) {
      if (!auto) return
      store.updateFaction(props.article.id, props.rel.id, f.id, { desc: fDraft.desc, color: fDraft.color })
    } else {
      store.updateFaction(props.article.id, props.rel.id, f.id, { ...fDraft })
    }
  }
  factionEditing.value = false
}

// 面板草稿自动提交：拖动/点选节点、点击空白画布、选中关系线或阵营标签都会关闭或切换
// 编辑面板，先把未保存的人物草稿（小传、阵营勾选）与阵营草稿落库，避免静默丢失；
// 改名撞重名时按自动提交规则处理（放弃改名、其余字段照常落库）
function commitEditingDrafts() {
  if (personEditing.value) savePerson(true)
  if (factionEditing.value) saveFaction(true)
}

async function removeFactionSel() {
  const f = factionById(factionView.value)
  if (!f) return
  if (!(await uiConfirm(`删除阵营「${f.name}」？该阵营下的人物将变为无阵营，人物本身保留。`, { danger: true }))) return
  store.removeFaction(props.article.id, props.rel.id, f.id)
  factionView.value = null
  factionEditing.value = false
}

function confirmEdge() {
  store.addEdge(props.article.id, props.rel.id, relFrom.value, relTo.value, edgeLabel.value.trim())
  clearSel()
}

function selectEdge(item) {
  commitEditingDrafts()
  selectedPerson.value = null
  relFrom.value = null
  relTo.value = null
  personEditing.value = false
  factionView.value = null
  factionEditing.value = false
  const toggle = selectedEdge.value === item.e.id ? null : item.e.id
  selectedEdge.value = toggle
  editLabel.value = item.e.label
  // 暗线草稿初始化：取消选择时一并清空
  editHidden.value = toggle ? !!item.e.isHidden : false
  editSecret.value = toggle ? item.e.secretNote || '' : ''
  editRevealTl.value = toggle ? item.e.revealRef?.tlId || '' : ''
  editRevealSeg.value = toggle ? item.e.revealRef?.segId || '' : ''
}

// 公开节点绑定：切换时间轴后重置条目选择
function onRevealTlChange() {
  editRevealSeg.value = ''
}

function saveEdge() {
  if (!selectedEdge.value) return
  store.updateEdge(props.article.id, props.rel.id, selectedEdge.value, {
    label: editLabel.value.trim(),
    isHidden: editHidden.value,
    secretNote: editSecret.value,
    revealRef: editRevealTl.value && editRevealSeg.value ? { tlId: editRevealTl.value, segId: editRevealSeg.value } : null
  })
  clearSel()
}

async function removeEdgeSel() {
  if (selectedEdge.value && !(await uiConfirm('删除该关系？', { danger: true }))) return
  if (selectedEdge.value) {
    store.removeEdge(props.article.id, props.rel.id, selectedEdge.value)
  }
  clearSel()
}

function onPersonDragStart(e, p) {
  if (!p) return
  draggingPerson.value = p.id
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', p.id)
}

function onPersonDragEnd() {
  draggingPerson.value = null
  dropFactionId.value = null
}

function factionDragOver(e, key) {
  if (!draggingPerson.value) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
  dropFactionId.value = key
}

function factionDragLeave(key) {
  if (dropFactionId.value === key) dropFactionId.value = null
}

function factionDrop(e, f) {
  if (!draggingPerson.value) return
  const p = personById(draggingPerson.value)
  if (p) {
    if (!f) {
      // 拖到「移出阵营」：清空全部阵营
      store.updatePerson(props.article.id, props.rel.id, p.id, { factionIds: [] })
    } else {
      // 拖到阵营标签：加入 / 退出该阵营（支持多阵营）
      const ids = new Set(p.factionIds || (p.factionId ? [p.factionId] : []))
      if (ids.has(f.id)) ids.delete(f.id)
      else ids.add(f.id)
      store.updatePerson(props.article.id, props.rel.id, p.id, { factionIds: [...ids] })
    }
  }
  draggingPerson.value = null
  dropFactionId.value = null
}

function clearSel() {
  selectedPerson.value = null
  selectedEdge.value = null
  relFrom.value = null
  relTo.value = null
  personEditing.value = false
  factionView.value = null
  factionEditing.value = false
  originPersonId.value = null
}

// 当前选中人物关联的时间轴事件：按时间轴在文章中的顺序、时间轴内文段顺序排列
const personTimelineItems = computed(() => {
  const pid = selectedPerson.value
  if (!pid) return []
  const items = []
  for (const c of props.article.children) {
    if (c.type !== 'timeline') continue
    for (const seg of c.segments || []) {
      if (seg.personLinks.some((pl) => pl.relationsId === props.rel.id && pl.personId === pid)) {
        items.push({ tlId: c.id, tlTitle: c.title, segId: seg.id, time: seg.time, event: seg.event, desc: seg.desc || '' })
      }
    }
  }
  return items
})

// ---------- 关系图谱摘要：汇总当前人物发起的连线（from = 本人），每条关系独立一行 ----------
// 对方指向本人的关系（to = 本人）不在本面板显示，在对方面板中查看；
// 对方人物按画布人物顺序排列，缺失/未命名时占位展示。
// 行内携带边引用（isHidden / secretNote / revealRef）与解析后的公开节点信息
const personRelations = computed(() => {
  const pid = selectedPerson.value
  if (!pid) return []
  const rows = []
  for (const e of props.rel.edges) {
    if (e.from !== pid) continue
    const otherId = e.to
    const idx = props.rel.persons.findIndex((p) => p.id === otherId)
    const reveal = resolveRevealItem(e)
    rows.push({
      edgeId: e.id,
      edge: e,
      otherId,
      otherName: idx >= 0 ? props.rel.persons[idx].name || '（未命名）' : '（未命名）',
      label: e.label || '',
      reveal,
      revealStale: !!(e.revealRef && !reveal),
      order: idx >= 0 ? idx : props.rel.persons.length
    })
  }
  return rows.sort((a, b) => a.order - b.order)
})

// 解析边的公开节点引用为时间轴条目信息；时间轴或条目已被删除时返回 null（失效）
function resolveRevealItem(edge) {
  const ref = edge?.revealRef
  if (!ref) return null
  for (const c of props.article.children) {
    if (c.type !== 'timeline' || c.id !== ref.tlId) continue
    const seg = (c.segments || []).find((s) => s.id === ref.segId)
    return seg ? { tlId: c.id, segId: seg.id, time: seg.time, event: seg.event } : null
  }
  return null
}

// 面板操作：一键公开（isHidden=false，画布立即恢复实线）/ 行内批注编辑
function publishEdge(edgeId) {
  store.updateEdge(props.article.id, props.rel.id, edgeId, { isHidden: false })
}

function saveSecretNote(edge) {
  store.updateEdge(props.article.id, props.rel.id, edge.id, { secretNote: edge.secretNote })
}

function toggleNoteEditor(edgeId) {
  noteEditingEdgeId.value = noteEditingEdgeId.value === edgeId ? null : edgeId
}

// 摘要跳转来源：点击「李四 - 仇敌」时记住当前人物（张三），画布上高亮其节点，
// 面板内出现「返回 张三」入口；任何非摘要链路的选中变化 / 面板关闭都清空，杜绝残留高亮
const originPersonId = ref(null)

function jumpFromSummary(otherId) {
  originPersonId.value = selectedPerson.value !== otherId ? selectedPerson.value : null
  jumpToPerson(otherId)
}

function backToOrigin() {
  if (!originPersonId.value) return
  const id = originPersonId.value
  originPersonId.value = null
  jumpToPerson(id)
}

// ---------- 人物信息浮窗：弹出时默认在人物关系工作区右下角，可全局拖动 ----------
const floatEl = ref(null)
const floatPos = ref(null)
let floatDrag = null

// 每次弹出重新锚定：右缘贴近人物关系工作区（.col）右缘、底部对齐工作区底部，
// 避开显示在工作区顶部的关系建立 / 人物编辑表单窗口
watch(selectedPerson, async (id) => {
  if (!id) return
  await nextTick()
  const el = floatEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const ws = el.closest('.col') || el.parentElement
  if (!ws) return
  const rr = ws.getBoundingClientRect()
  floatPos.value = {
    x: Math.max(8, rr.right - rect.width - 10),
    y: Math.max(8, rr.bottom - rect.height - 12)
  }
})

function floatStyle() {
  if (!floatPos.value) return {}
  return { left: floatPos.value.x + 'px', top: floatPos.value.y + 'px', right: 'auto' }
}

function floatDown(e) {
  // 人物拖拽徽章使用 HTML5 drag，交给浏览器处理，不启动浮窗拖动
  if (e.target.closest?.('.drag-badge')) return
  const el = floatEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (!floatPos.value) floatPos.value = { x: rect.left, y: rect.top }
  floatDrag = {
    startX: floatPos.value.x,
    startY: floatPos.value.y,
    downX: e.clientX,
    downY: e.clientY,
    w: rect.width,
    h: rect.height
  }
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
}

function floatMove(e) {
  if (!floatDrag) return
  const nx = floatDrag.startX + (e.clientX - floatDrag.downX)
  const ny = floatDrag.startY + (e.clientY - floatDrag.downY)
  // 全局自由拖动：可在整个窗口范围内移动，保持浮窗至少 60px 可见
  floatPos.value = {
    x: Math.min(Math.max(nx, 60 - floatDrag.w), window.innerWidth - 60),
    y: Math.min(Math.max(ny, 0), window.innerHeight - 40)
  }
}

function floatUp() {
  floatDrag = null
}
</script>

<template>
  <div class="rel-root">
  <div class="rel-toolbar">
    <span class="add-box">
      <input v-model="newName" :class="{ dup: newNameDup }" placeholder="人物名称" @keyup.enter="addPerson" />
      <button class="btn small" :disabled="newNameDup" @click="addPerson">+ 添加人物</button>
      <span v-if="newNameDup" class="dup-hint">该图谱已有人物同名</span>
    </span>
    <span class="search-box">
      <input
        v-model="searchName"
        placeholder="搜索人物并跳转"
        @keyup.enter="onSearchEnter"
        @keydown.esc="searchName = ''"
        @focus="searchOpen = true"
        @blur="searchOpen = false"
      />
      <div v-if="searchOpen && shownMatches.length" class="search-list">
        <div
          v-for="p in shownMatches"
          :key="p.id"
          class="search-row"
          :title="`点击跳转到「${p.name || '未命名'}」的节点`"
          @mousedown.prevent="onSearchJump(p)"
        >
          <i class="dot" :style="{ background: factionColor(p) || '#94a3b8' }"></i>
          {{ p.name || '（未命名）' }}
          <span v-if="p.note" class="search-note">{{ p.note }}</span>
        </div>
        <div v-if="searchMatches.length > shownMatches.length" class="search-note search-more">
          共 {{ searchMatches.length }} 个匹配，仅显示前 {{ shownMatches.length }} 个
        </div>
      </div>
    </span>
    <span class="add-box">
      <input v-model="newFactionName" :class="{ dup: newFactionDup }" placeholder="阵营名称" @keyup.enter="addFaction" />
      <button class="btn small" :disabled="newFactionDup" @click="addFaction">+ 添加阵营</button>
      <span v-if="newFactionDup" class="dup-hint">该图谱已有阵营同名</span>
    </span>
    <label class="hidden-lines-toggle" title="切换暗线在画布上的显示：关闭后以普通读者视角检查信息差">
      <input type="checkbox" v-model="showHiddenLines" />
      显示隐藏线
    </label>
  </div>

  <div v-if="rel.factions.length || draggingPerson" class="faction-row">
    <span class="faction-label">阵营：</span>
    <span
      v-for="f in rel.factions"
      :key="f.id"
      class="faction-chip"
      :class="{ sel: factionView === f.id, drop: dropFactionId === f.id }"
      :style="{ borderColor: f.color }"
      :title="f.desc || '点击查看阵营描述，拖动人物到此处加入 / 退出该阵营（支持多阵营）'"
      @click="selectFaction(f)"
      @dragover="factionDragOver($event, f.id)"
      @dragleave="factionDragLeave(f.id)"
      @drop="factionDrop($event, f)"
    >
      <i class="dot" :style="{ background: f.color }"></i>{{ f.name || '未命名阵营' }}
    </span>
    <span
      v-if="draggingPerson"
      class="faction-chip drop-none"
      :class="{ drop: dropFactionId === 'none' }"
      @dragover="factionDragOver($event, 'none')"
      @dragleave="factionDragLeave('none')"
      @drop="factionDrop($event, null)"
    >
      移出阵营
    </span>
  </div>

  <div v-if="relFrom && relTo" class="rel-form">
    为「{{ personNameOf(relFrom) }}」与「{{ personNameOf(relTo) }}」建立关系：
    <input v-model="edgeLabel" placeholder="关系描述，如：师徒 / 母子" @keyup.enter="confirmEdge" />
    <button class="btn small primary" @click="confirmEdge">确定</button>
    <button class="btn small" @click="clearSel">取消</button>
  </div>

  <div v-if="personEditing" class="rel-form person-form">
    <div class="pf-row">
      <input v-model="pDraft.name" :class="{ dup: pDraftNameDup }" placeholder="人物名称" @keyup.enter="savePerson()" />
      <input v-model="pDraft.note" placeholder="备注（可选）" />
    </div>
    <div v-if="pDraftNameDup" class="dup-hint-block">该图谱已有人物同名</div>
    <div class="pf-factions">
      <span class="pv-label">所属阵营（可多选，首选第一阵营外圈显示、次选第二阵营内圈显示）</span>
      <label v-for="f in rel.factions" :key="f.id" class="pf-faction-check">
        <input type="checkbox" :value="f.id" v-model="pDraft.factionIds" />
        <i class="dot" :style="{ background: f.color }"></i>{{ f.name || '未命名阵营' }}
      </label>
      <span v-if="!rel.factions.length" class="pf-none">（暂无阵营，可先在上方添加）</span>
    </div>
    <textarea v-model="pDraft.bio" class="pf-bio" placeholder="人物小传：出身、经历、性格……"></textarea>
    <div class="pf-actions">
      <button class="btn small primary" :disabled="pDraftNameDup" @click="savePerson()">保存</button>
      <button class="btn small" @click="personEditing = false">取消</button>
    </div>
  </div>

  <div v-if="selectedPerson && !personEditing" ref="floatEl" class="person-float" :style="floatStyle()">
    <button class="pf-close icon-btn" title="关闭" @click="clearSel">✕</button>
    <div
      class="pv-head pf-drag"
      title="按住拖动浮动窗"
      @pointerdown="floatDown"
      @pointermove="floatMove"
      @pointerup="floatUp"
      @pointercancel="floatUp"
    >
      <span
        class="drag-badge"
        draggable="true"
        title="按住此徽章拖到上方阵营标签，加入 / 退出该阵营"
        @dragstart="onPersonDragStart($event, personById(selectedPerson))"
        @dragend="onPersonDragEnd"
      >⠿ {{ personById(selectedPerson)?.name || '（未命名）' }}</span>
      <span
        v-for="(f, i) in factionsOf(personById(selectedPerson))"
        :key="f.id"
        class="faction-chip mini"
        :style="{ borderColor: f.color }"
      >
        <i class="dot" :style="{ background: f.color }"></i>
        {{ f.name || '未命名阵营' }}
        <span v-if="i === 0" class="ring-tag" title="第一阵营，显示为节点外圈颜色">主</span>
        <span v-else-if="i === 1" class="ring-tag" title="第二阵营，显示为节点内圈颜色">副</span>
      </span>
      <span v-if="personById(selectedPerson)?.note" class="pv-note">{{ personById(selectedPerson).note }}</span>
      <!-- pointerdown.stop：避免头部浮窗拖动的 setPointerCapture 吞掉按钮 click -->
      <button
        v-if="originPersonId"
        class="btn small pv-back"
        title="回到摘要跳转的来源人物"
        @pointerdown.stop
        @click="backToOrigin"
      >
        ← 返回 {{ personNameOf(originPersonId) }}
      </button>
    </div>
    <div class="pv-bio">
      <div class="pv-label">人物小传</div>
      <div class="pv-bio-text">{{ personById(selectedPerson)?.bio || '（暂无小传，点击「编辑人物」填写）' }}</div>
    </div>
    <div class="pt-box">
      <div class="pv-label">关系图谱摘要</div>
      <div class="pv-sub">人物关系</div>
      <div v-if="personRelations.length === 0" class="pt-empty">（暂无人物关系，可在画布中拖拽两个节点建立连线）</div>
      <template v-for="r in personRelations" :key="r.edgeId">
        <div
          class="pt-row"
          :class="{ 'pt-row-dark': r.edge.isHidden }"
          :title="`点击跳转到「${r.otherName}」的节点`"
          @click="jumpFromSummary(r.otherId)"
        >
          <span v-if="r.edge.isHidden" class="dark-tag" title="暗线：小说内尚未公开的关系，仅作者可见">【暗线】</span>
          <span class="pt-event">{{ r.otherName }}</span>
          <span class="pt-note">{{ r.label || '（未填写关系）' }}</span>
          <span v-if="r.edge.isHidden" class="row-actions" @click.stop>
            <button class="btn small" title="将此关系公开：画布恢复普通实线" @click.stop="publishEdge(r.edgeId)">公开</button>
            <button class="btn small" :class="{ on: noteEditingEdgeId === r.edgeId }" @click.stop="toggleNoteEditor(r.edgeId)">批注</button>
          </span>
        </div>
        <!-- 暗线行附属：行内批注编辑框（v-model 直写边对象，change/enter 落库） -->
        <div v-if="r.edge.isHidden && noteEditingEdgeId === r.edgeId" class="pt-note-editor" @click.stop>
          <input
            v-model="r.edge.secretNote"
            placeholder="内部批注：创作意图、伏笔计划……"
            @change="saveSecretNote(r.edge)"
            @keyup.enter="saveSecretNote(r.edge)"
          />
        </div>
        <!-- 预定公开节点：绑定的时间轴条目，点击跳转；引用失效时占位提示 -->
        <div v-if="r.edge.revealRef" class="pt-reveal" @click.stop>
          <span
            v-if="r.reveal"
            class="pt-reveal-text"
            title="点击跳转到该时间轴条目"
            @click="store.focusChild(r.reveal.tlId, null, r.reveal.segId)"
          >⏱ 预定公开：{{ r.reveal.time || '（无时间）' }} - {{ r.reveal.event || '（未填写事件）' }}</span>
          <span v-else class="pt-reveal-text stale">⏱ 预定公开节点已失效（引用的时间轴或条目已被删除）</span>
        </div>
      </template>
      <div class="pv-sub">关联时间轴（按顺序）</div>
      <div v-if="personTimelineItems.length === 0" class="pt-empty">（该人物暂无关联的时间轴事件）</div>
      <div
        v-for="(it, idx) in personTimelineItems"
        :key="idx"
        class="pt-row"
        :title="`来自「${it.tlTitle}」，点击跳转到该条目`"
        @click="store.focusChild(it.tlId, null, it.segId)"
      >
        <span class="pt-time">{{ it.time || '（无时间）' }}</span>
        <span class="pt-event">{{ it.event || '（未填写事件）' }}</span>
      </div>
    </div>
    <div class="pf-actions">
      <button class="btn small" @click="startEditPerson(personById(selectedPerson))">编辑人物</button>
      <button class="btn small danger" @click="removePersonSel">删除人物</button>
      <button class="btn small" @click="clearSel">清除选择</button>
    </div>
  </div>

  <div v-if="factionView && !factionEditing" class="rel-form person-form">
    <div class="pv-head">
      <b>{{ factionById(factionView)?.name || '未命名阵营' }}</b>
      <i class="dot big" :style="{ background: factionById(factionView)?.color }"></i>
      <span class="pv-note">{{ rel.persons.filter((p) => (p.factionIds || []).includes(factionView)).length }} 名成员</span>
    </div>
    <div v-if="factionById(factionView)?.desc" class="pv-bio">
      <div class="pv-label">阵营描述</div>
      <div class="pv-bio-text">{{ factionById(factionView)?.desc }}</div>
    </div>
    <div class="pt-box">
      <div v-if="factionMembers.length === 0" class="pt-empty">（该阵营暂无成员，可将画布中的节点拖到阵营标签加入）</div>
      <div
        v-for="p in factionMembers"
        :key="p.id"
        class="pt-row"
        :title="`点击跳转到「${p.name || '未命名'}」的节点`"
        @click="jumpToPerson(p.id)"
      >
        <span class="pt-event">{{ p.name || '（未命名）' }}</span>
        <span v-if="p.note" class="pt-note">{{ p.note }}</span>
      </div>
    </div>
    <div class="pf-actions">
      <button class="btn small" @click="startEditFaction(factionById(factionView))">编辑阵营</button>
      <button class="btn small danger" @click="removeFactionSel">删除阵营</button>
      <button class="btn small" @click="factionView = null">清除选择</button>
    </div>
  </div>

  <div v-if="factionEditing" class="rel-form person-form">
    <div class="pf-row">
      <input v-model="fDraft.name" :class="{ dup: fDraftNameDup }" placeholder="阵营名称" @keyup.enter="saveFaction()" />
      <div class="swatches">
        <i
          v-for="c in FACTION_COLORS"
          :key="c"
          class="swatch"
          :class="{ on: fDraft.color === c }"
          :style="{ background: c }"
          @click="fDraft.color = c"
        ></i>
      </div>
    </div>
    <div v-if="fDraftNameDup" class="dup-hint-block">该图谱已有阵营同名</div>
    <textarea v-model="fDraft.desc" class="pf-bio" placeholder="阵营描述：立场、目标、势力范围……"></textarea>
    <div class="pf-actions">
      <button class="btn small primary" :disabled="fDraftNameDup" @click="saveFaction()">保存</button>
      <button class="btn small" @click="factionEditing = false">取消</button>
    </div>
  </div>

  <div v-if="selectedEdge" class="rel-form">
    关系描述：
    <input v-model="editLabel" placeholder="关系描述" @keyup.enter="saveEdge" />
    <label class="dark-check" title="暗线代表小说内尚未公开的关系，画布以灰色虚线呈现，仅作者可见">
      <input type="checkbox" v-model="editHidden" />
      设为暗线（仅作者可见）
    </label>
    <div v-if="editHidden" class="dark-fields">
      <input v-model="editSecret" class="dark-secret" placeholder="内部批注：创作意图、伏笔计划，如「此时王五还不知道张三是卧底」" />
      <div class="reveal-row">
        <span class="reveal-label">预定公开节点（规划标注，公开仍需手动）：</span>
        <select v-model="editRevealTl" @change="onRevealTlChange">
          <option value="">（不绑定）</option>
          <option v-for="tl in timelineChildren" :key="tl.id" :value="tl.id">{{ tl.title || '未命名时间轴' }}</option>
        </select>
        <select v-model="editRevealSeg" :disabled="!editRevealTl">
          <option value="">（不绑定）</option>
          <option v-for="seg in revealSegOptions" :key="seg.id" :value="seg.id">
            {{ seg.time || '（无时间）' }} - {{ seg.event || '（未填写事件）' }}
          </option>
        </select>
        <button v-if="editRevealTl" class="btn small" title="清除公开节点绑定" @click="editRevealTl = ''; editRevealSeg = ''">清除绑定</button>
      </div>
    </div>
    <div class="edge-form-actions">
      <button class="btn small primary" @click="saveEdge">保存</button>
      <button class="btn small danger" @click="removeEdgeSel">删除关系</button>
    </div>
  </div>

  <svg
    class="rel-canvas"
    :class="{ panning }"
    :viewBox="viewBox"
    @pointerdown.self="canvasDown"
    @pointermove="canvasMove"
    @pointerup="canvasUp"
    @pointercancel="canvasUp"
    @wheel.prevent="onWheel"
    @dragover.prevent
    @drop.prevent
  >
    <defs>
      <marker id="arrow-normal" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" fill="#94a3b8"></path>
      </marker>
      <marker id="arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" fill="#d97706"></path>
      </marker>
    </defs>

    <text v-if="rel.persons.length === 0" x="300" y="200" text-anchor="middle" class="canvas-hint">暂无人物</text>

    <g
      v-for="item in visibleEdgePaths"
      :key="item.e.id"
      class="edge"
      :class="{ sel: selectedEdge === item.e.id, hidden: item.e.isHidden, dim: item.dim }"
      @click.stop="selectEdge(item)"
    >
      <path class="hit" :d="item.d"></path>
      <path
        class="line"
        :d="item.d"
        :marker-end="selectedEdge === item.e.id ? 'url(#arrow-sel)' : 'url(#arrow-normal)'"
      ></path>
      <text
        :transform="`translate(${item.label.x} ${item.label.y}) rotate(${item.ang})`"
        text-anchor="middle"
        dominant-baseline="central"
        >{{ item.e.label }}</text
      >
    </g>

    <g
      v-for="p in rel.persons"
      :key="p.id"
      class="node"
      :class="{ sel: selectedPerson === p.id, origin: originPersonId === p.id, dim: dimPersonIds.has(p.id) }"
      @pointerdown.stop.prevent="nodeDown($event, p)"
      @pointermove="nodeMove($event, p)"
      @pointerup="nodeUp"
      @pointercancel="nodeUp"
      @dblclick.stop="startEditPerson(p)"
    >
      <title>{{ (p.name || '未命名') + (p.bio ? '\n' + p.bio : p.note ? '：' + p.note : '') }}</title>
      <!-- 外圈 = 第一阵营颜色（节点描边），内圈 = 第二阵营颜色 -->
      <circle :cx="p.x" :cy="p.y" r="22" :style="factionColor(p) ? { stroke: factionColor(p) } : null"></circle>
      <circle
        v-if="innerFactionColor(p)"
        :cx="p.x"
        :cy="p.y"
        r="14"
        :style="{ stroke: innerFactionColor(p), fill: 'none' }"
      ></circle>
      <text :x="p.x" :y="p.y + 38">{{ p.name || '（未命名）' }}</text>
    </g>
  </svg>
  </div>
</template>

<style scoped>
.rel-root {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
}
.person-float {
  position: fixed;
  top: 96px;
  right: 16px;
  width: min(340px, 92%);
  max-height: min(70vh, calc(100vh - 24px));
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 30px 12px 12px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.14);
  z-index: 60;
}
.canvas-hint {
  fill: var(--muted);
  font-size: 13px;
}
.search-box { position: relative; }
.search-list {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  min-width: 190px;
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
  z-index: 70;
}
.search-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
}
.search-row:hover { background: var(--card-hi); }
.search-row .search-note { flex: 1; min-width: 0; }
.search-note {
  color: var(--muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-more { padding: 4px 8px; }

/* ---------- 同图谱重名提示：输入框红边框 + 下方红色小字 ---------- */
/* 工具栏内的提示行用绝对定位（仿搜索下拉），不挤占工具栏行高 */
.add-box { position: relative; display: inline-flex; align-items: center; gap: 8px; }
input.dup { border-color: var(--danger); }
.dup-hint {
  position: absolute;
  top: calc(100% + 3px);
  left: 0;
  color: var(--danger);
  font-size: 11px;
  white-space: nowrap;
  z-index: 70;
}
/* 编辑表单内的提示行为常规块级，随表单布局排布 */
.dup-hint-block { color: var(--danger); font-size: 11px; }
.ring-tag {
  font-size: 10px;
  line-height: 1.4;
  color: var(--muted);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 0 3px;
  white-space: nowrap;
}
.pt-box { border-top: 1px dashed var(--border); margin-top: 10px; padding-top: 8px; max-height: 240px; overflow-y: auto; }
.pv-sub { color: var(--muted); font-size: 11px; font-weight: 600; margin: 8px 0 3px; }
.pv-back { flex: 0 0 auto; margin-left: auto; }
.pt-empty { color: var(--muted); font-size: 12px; }
.pt-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 5px 6px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
}
.pt-row:hover { background: var(--card-hi); }
.pt-time {
  flex: 0 0 88px;
  color: var(--accent);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pt-event { flex: 1; min-width: 0; word-break: break-word; }
.pt-note {
  color: var(--muted);
  font-size: 11px;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drag-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 10px;
  border: 1px dashed var(--accent);
  border-radius: 999px;
  background: rgba(37, 99, 235, 0.06);
  cursor: grab;
  font-weight: 700;
  user-select: none;
}
.drag-badge:active {
  cursor: grabbing;
}
.faction-chip.drop {
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.35);
  background: rgba(37, 99, 235, 0.08);
}
.faction-chip.drop-none {
  border-style: dashed;
  color: var(--muted);
}

/* ---------- 暗线管理：工具栏开关 / 边编辑框 / 面板摘要 ---------- */
.hidden-lines-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
  cursor: pointer;
  user-select: none;
}

.dark-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.dark-fields { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.dark-secret { width: 100%; }

.reveal-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.reveal-row select { max-width: 180px; font-size: 12px; }
.reveal-label { font-size: 11px; color: var(--muted); }

.edge-form-actions { display: flex; gap: 8px; }

.dark-tag {
  flex: 0 0 auto;
  color: var(--danger);
  font-size: 11px;
  font-weight: 700;
}

.pt-row-dark .pt-event { color: var(--danger); }

.row-actions { display: inline-flex; gap: 4px; flex: 0 0 auto; }
.row-actions .btn.on { border-color: var(--accent); color: var(--accent); }

.pt-note-editor { padding: 4px 6px 2px 6px; }
.pt-note-editor input { width: 100%; font-size: 12px; }

.pt-reveal { padding: 2px 6px; font-size: 11px; }
.pt-reveal-text { color: var(--muted); cursor: pointer; }
.pt-reveal-text:hover { color: var(--accent); }
.pt-reveal-text.stale { color: var(--danger); cursor: default; }
</style>
