<script setup>
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { store } from '../store'
import { uiConfirm } from '../dialog'
import LinkPicker from './LinkPicker.vue'

const props = defineProps({
  article: { type: Object, required: true },
  expanded: { type: Object, required: true }
})

const timelines = computed(() => props.article.children.filter((c) => c.type === 'timeline'))

const editing = reactive(new Set())
const draft = reactive({})
const errors = reactive({})
const dragOn = reactive({})
const picker = ref(null)

// 拖拽状态：mode='seg' 列内排序 + 分支文段跨列拖入主线；mode='branch' 整条分支并入主线
const drag = reactive({
  active: false,
  mode: 'seg',
  timelineId: null,
  branchId: null,
  srcKind: 'main',
  segId: null,
  fromIndex: -1,
  overIndex: -1,
  before: false
})

// ---------- 分支推演：多列视图（主线 + 分支并排），容器滚动条负责浏览 ----------
const activeBranch = reactive({})

// 每条时间轴渲染为多列：主线列 + 各分支列并排
function colsOf(tl) {
  const cols = [{ kind: 'main', tl, branchId: null, branch: null, segments: tl.segments }]
  for (const b of tl.branches || []) {
    cols.push({ kind: 'branch', tl, branchId: b.id, branch: b, segments: b.segments })
  }
  return cols
}

function toggle(id) {
  if (props.expanded.has(id)) props.expanded.delete(id)
  else props.expanded.add(id)
}

async function removeTl(tl) {
  if (!(await uiConfirm(`删除时间轴「${tl.title}」及其全部文段与分支？`, { danger: true }))) return
  props.expanded.delete(tl.id)
  store.removeChild(props.article.id, tl.id)
}

function addSegment(tl, branchId = null) {
  const seg = store.addSegment(props.article.id, tl.id, branchId)
  if (!seg) return
  draft[seg.id] = { time: '', event: '', desc: '' }
  editing.add(seg.id)
  delete errors[seg.id]
  nextTick(() => {
    const el = document.querySelector(`[data-seg-event="${seg.id}"]`)
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  })
}

// 列头「+ 新建」信号：直接向指定时间轴追加文段并进入编辑（仅主线）
watch(
  () => store.segFocus,
  (sf) => {
    if (!sf?.tlId) return
    const tl = props.article.children.find((c) => c.type === 'timeline' && c.id === sf.tlId)
    if (tl) addSegment(tl)
  }
)

function startEdit(seg) {
  draft[seg.id] = { time: seg.time, event: seg.event, desc: seg.desc || '' }
  editing.add(seg.id)
  delete errors[seg.id]
}

function saveEdit(col, seg) {
  const d = draft[seg.id] || { time: '', event: '', desc: '' }
  if (!d.event.trim()) {
    errors[seg.id] = '事件内容不能为空'
    return
  }
  store.updateSegment(props.article.id, col.tl.id, seg.id, { time: d.time, event: d.event, desc: d.desc }, col.branchId)
  finishEdit(seg)
}

function cancelEdit(seg) {
  finishEdit(seg)
}

function finishEdit(seg) {
  editing.delete(seg.id)
  delete errors[seg.id]
  delete draft[seg.id]
}

async function removeSeg(col, seg) {
  if (!(await uiConfirm('删除该文段？', { danger: true }))) return
  finishEdit(seg)
  store.removeSegment(props.article.id, col.tl.id, seg.id, col.branchId)
}

function toggleDesc(col, seg) {
  store.updateSegment(props.article.id, col.tl.id, seg.id, { descHidden: !seg.descHidden }, col.branchId)
}

// ---------- 分叉与分支管理 ----------
// 从主线文段创建分支：复制该节点之后的文段；创建后自动选中
function createBranchFrom(col, seg) {
  if (col.kind !== 'main') return
  const b = store.createBranch(props.article.id, col.tl.id, seg.id)
  if (b) activeBranch[col.tl.id] = b.id
}

// 分叉起点标识：由该主线节点分出的全部分支
function branchesFrom(tl, segId) {
  return (tl.branches || []).filter((b) => b.fromSegId === segId)
}

function toggleBranchSel(col) {
  activeBranch[col.tl.id] = activeBranch[col.tl.id] === col.branchId ? null : col.branchId
}

async function removeBranchSel(col) {
  // 空分支一键删除（无需确认），非空分支保留确认
  if (col.segments.length && !(await uiConfirm(`删除分支「${col.branch.title}」及其全部文段？`, { danger: true }))) return
  if (activeBranch[col.tl.id] === col.branchId) activeBranch[col.tl.id] = null
  store.removeBranch(props.article.id, col.tl.id, col.branchId)
}

// 分支并入主线（按钮）：按原顺序插到分叉点之后，Ctrl+Z 可撤销
function mergeBranch(col) {
  if (col.kind !== 'branch') return
  if (!forkSourceOf(col) || !col.segments.length) return
  store.mergeBranchToMain(props.article.id, col.tl.id, col.branchId)
}

// 分支列头来源标注：分叉节点存在则显示「时间 - 事件」，删除后显示失效提示
function forkSourceOf(col) {
  return col.tl.segments.find((s) => s.id === col.branch.fromSegId) || null
}

function focusForkSource(col) {
  const el = document.querySelector(`[data-seg-id="${col.branch.fromSegId}"]`)
  el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

// ---------- 拖拽排序（列内）与跨列并入主线 ----------
function resetDrag() {
  drag.active = false
  drag.mode = 'seg'
  drag.timelineId = null
  drag.branchId = null
  drag.srcKind = 'main'
  drag.segId = null
  drag.fromIndex = -1
  drag.overIndex = -1
  drag.before = false
}

function onDragStart(e, col, index) {
  drag.active = true
  drag.mode = 'seg'
  drag.timelineId = col.tl.id
  drag.branchId = col.branchId
  drag.srcKind = col.kind
  drag.segId = col.segments[index].id
  drag.fromIndex = index
  drag.overIndex = index
  drag.before = true
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', col.segments[index].id)
}

// 分支列头拖拽 = 整条分支并入主线；分叉点已删除或分支为空时不允许发起
function beginBranchDrag(e, col) {
  if (col.kind !== 'branch' || !forkSourceOf(col) || !col.segments.length) return
  drag.active = true
  drag.mode = 'branch'
  drag.timelineId = col.tl.id
  drag.branchId = col.branchId
  drag.srcKind = 'branch'
  drag.segId = null
  drag.fromIndex = -1
  drag.overIndex = -1
  drag.before = false
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', col.branchId)
}

// 跨列并入源判定：分支文段 / 分支列头拖到主线列时返回源分支（分叉点已删除则返回 null，禁止并入）
function crossMergeSource(tl) {
  if (!drag.active || drag.timelineId !== tl.id) return null
  if (drag.mode === 'seg' && drag.srcKind !== 'branch') return null
  const b = (tl.branches || []).find((x) => x.id === drag.branchId)
  return b && store.branchForkLive(tl, b) ? b : null
}

// 当前拖拽是否可落在该列：同列排序，或主线列接收跨列并入
function dropAllowed(col) {
  if (!drag.active || drag.timelineId !== col.tl.id) return false
  if (col.kind === 'main' && crossMergeSource(col.tl)) return true
  return drag.mode === 'seg' && drag.branchId === col.branchId
}

function armDrag(e, segId) {
  dragOn[segId] = true
  e.currentTarget.closest('.seg')?.setAttribute('draggable', 'true')
}

function disarmDrag(e, segId) {
  dragOn[segId] = false
  e.currentTarget.closest('.seg')?.setAttribute('draggable', 'false')
}

function onDragEnd(e, segId) {
  dragOn[segId] = false
  e.currentTarget.setAttribute('draggable', 'false')
  resetDrag()
}

function onSegDragOver(e, col, index) {
  if (!dropAllowed(col)) return
  e.preventDefault()
  e.stopPropagation()
  e.dataTransfer.dropEffect = 'move'
  const rect = e.currentTarget.getBoundingClientRect()
  drag.overIndex = index
  drag.before = e.clientY < rect.top + rect.height / 2
}

function onListDragOver(e, col) {
  if (!dropAllowed(col)) return
  e.preventDefault()
  drag.overIndex = col.segments.length - 1
  drag.before = false
}

function doDrop(col, overIndex, before) {
  let to = before ? overIndex : overIndex + 1
  const from = drag.fromIndex
  if (to > from) to -= 1
  if (from >= 0 && to !== from) {
    store.moveSegment(props.article.id, col.tl.id, from, to, col.branchId)
  }
}

function onSegDrop(e, col) {
  if (!dropAllowed(col)) return
  e.preventDefault()
  const src = col.kind === 'main' ? crossMergeSource(col.tl) : null
  if (src) {
    // 跨列并入：单文段移入主线指定位置；分支列头拖入 = 整条并入（默认分叉点之后）
    if (drag.mode === 'branch') {
      store.mergeBranchToMain(props.article.id, col.tl.id, src.id)
    } else {
      const at = drag.before ? drag.overIndex : drag.overIndex + 1
      store.moveSegmentToMain(props.article.id, col.tl.id, src.id, drag.segId, at)
    }
  } else {
    doDrop(col, drag.overIndex, drag.before)
  }
  resetDrag()
}

function onListDrop(e, col) {
  if (!dropAllowed(col)) return
  e.preventDefault()
  const src = col.kind === 'main' ? crossMergeSource(col.tl) : null
  if (src) {
    if (drag.mode === 'branch') {
      store.mergeBranchToMain(props.article.id, col.tl.id, src.id)
    } else {
      store.moveSegmentToMain(props.article.id, col.tl.id, src.id, drag.segId, col.segments.length)
    }
  } else {
    doDrop(col, col.segments.length - 1, false)
  }
  resetDrag()
}

function indicator(col, i, flag) {
  if (!dropAllowed(col)) return false
  return drag.overIndex === i && drag.before === flag
}

// Ctrl+Z 撤销拖移并入：还原到拖移之前的状态（输入框内文本撤销不受影响）
function onUndoKeydown(e) {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
  if (String(e.key).toLowerCase() !== 'z') return
  const t = e.target
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  if (store.undoLastTimelineMove()) e.preventDefault()
}
onMounted(() => window.addEventListener('keydown', onUndoKeydown))
onUnmounted(() => window.removeEventListener('keydown', onUndoKeydown))

// ---------- 关联（章节 / 人物） ----------
function openPicker(col, seg, mode) {
  picker.value = { tlId: col.tl.id, segId: seg.id, branchId: col.branchId, mode }
}

function onPickDoc(docId) {
  store.addDocLink(props.article.id, picker.value.tlId, picker.value.segId, docId, picker.value.branchId)
  picker.value = null
}

function onPickPerson(relationsId, personId) {
  store.addPersonLink(props.article.id, picker.value.tlId, picker.value.segId, relationsId, personId, picker.value.branchId)
  picker.value = null
}

function childTitle(childId) {
  const c = store.childById(props.article, childId)
  return c ? c.title : '（已删除）'
}

function personName(relationsId, personId) {
  const rel = store.childById(props.article, relationsId)
  const p = rel?.persons.find((x) => x.id === personId)
  return p ? p.name : '（已删除人物）'
}
</script>

<template>
  <div
    v-for="tl in timelines"
    :key="tl.id"
    class="child-card"
    :class="{ expanded: expanded.has(tl.id) }"
    :data-child-id="tl.id"
  >
    <div class="child-head" @click="toggle(tl.id)">
      <span class="chev">
        <!-- Lucide chevron-down / chevron-right：标准折叠指示图标 -->
        <svg v-if="expanded.has(tl.id)" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        <svg v-else viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
      </span>
      <input class="child-title" v-model="tl.title" placeholder="时间轴标题" @click.stop />
      <button class="icon-btn danger" title="删除时间轴" @click.stop="removeTl(tl)">✕</button>
    </div>

    <div v-if="expanded.has(tl.id)" class="child-body">
      <!-- 多列推演视图：常规态垂直滚动，最大化窗口时双向滚动 -->
      <div class="tl-viewport">
        <div class="tl-canvas">
          <div
            v-for="col in colsOf(tl)"
            :key="col.branchId || 'main'"
            class="tl-col"
            :class="[
              col.kind,
              {
                sel: col.kind === 'branch' && activeBranch[col.tl.id] === col.branchId,
                dim: col.kind === 'branch' && activeBranch[col.tl.id] && activeBranch[col.tl.id] !== col.branchId,
                empty: col.kind === 'branch' && !col.segments.length
              }
            ]"
          >
            <!-- 分支列头：标题 / 分叉来源 / 并入主线 / 删除；列头可拖拽到主线列整条并入 -->
            <div
              v-if="col.kind === 'branch'"
              class="branch-head"
              :class="{ mergeable: forkSourceOf(col) && col.segments.length }"
              draggable="true"
              @dragstart="beginBranchDrag($event, col)"
              @dragend="resetDrag()"
              @click="toggleBranchSel(col)"
            >
              <input
                v-model="col.branch.title"
                class="branch-title"
                placeholder="分支标题"
                @click.stop
                @pointerdown.stop
              />
              <span
                class="branch-src"
                :class="{ stale: !forkSourceOf(col) }"
                :title="forkSourceOf(col) ? `分叉自主线「${forkSourceOf(col).time || '（无时间）'} - ${forkSourceOf(col).event || '（未填写事件）'}」，点击定位` : '主线分叉节点已被删除，分支数据完整保留'"
                @click.stop="focusForkSource(col)"
              >
                ⑂ {{ forkSourceOf(col) ? `${forkSourceOf(col).time || '（无时间）'} - ${forkSourceOf(col).event || '（未填写事件）'}` : '原分叉点已删除' }}
              </span>
              <button
                class="btn small"
                title="整条分支按原顺序并入主线（插到分叉点之后，Ctrl+Z 可撤销）；也可直接把本列头拖到主线列完成并入。分叉点已删除时不可并入"
                :disabled="!forkSourceOf(col) || !col.segments.length"
                @click.stop="mergeBranch(col)"
              >
                并入主线
              </button>
              <button class="icon-btn danger" title="删除分支" @click.stop="removeBranchSel(col)">✕</button>
            </div>

            <div class="seg-list" @dragover="onListDragOver($event, col)" @drop="onListDrop($event, col)">
              <div
                v-for="(seg, i) in col.segments"
                :key="seg.id"
                class="seg"
                :data-seg-id="seg.id"
                :class="{
                  dragging: drag.active && drag.timelineId === col.tl.id && drag.branchId === col.branchId && drag.fromIndex === i,
                  'drop-before': indicator(col, i, true),
                  'drop-after': indicator(col, i, false)
                }"
                :draggable="false"
                @dragstart="onDragStart($event, col, i)"
                @dragend="onDragEnd($event, seg.id)"
                @dragover="onSegDragOver($event, col, i)"
                @drop="onSegDrop($event, col)"
              >
                <div class="seg-top">
                  <span
                    v-if="!editing.has(seg.id)"
                    class="seg-handle"
                    :title="col.kind === 'branch' ? '拖动调整顺序；拖入主线列可移回主线' : '拖动调整顺序'"
                    @mousedown="armDrag($event, seg.id)"
                    @mouseup="disarmDrag($event, seg.id)"
                  >⠿</span>

                  <template v-if="editing.has(seg.id)">
                    <div class="seg-edit">
                      <div class="row">
                        <input class="time-input" v-model="draft[seg.id].time" placeholder="时间（可留空）" />
                        <input
                          class="event-input"
                          :data-seg-event="seg.id"
                          v-model="draft[seg.id].event"
                          placeholder="事件内容（必填）"
                        />
                      </div>
                      <textarea
                        class="seg-desc-input"
                        v-model="draft[seg.id].desc"
                        rows="3"
                        placeholder="描述（可选）：补充事件背景、细节、影响等"
                      ></textarea>
                    </div>
                  </template>
                  <template v-else>
                    <div class="seg-time">
                      <span v-if="seg.time">{{ seg.time }}</span>
                      <span v-else class="blank">（无时间）</span>
                    </div>
                    <div class="seg-event" :class="{ blank: !seg.event }">{{ seg.event || '（未填写事件，点击「编辑」补充）' }}</div>
                  </template>
                </div>

                <div v-if="!editing.has(seg.id) && seg.desc && !seg.descHidden" class="seg-desc">{{ seg.desc }}</div>

                <div v-if="editing.has(seg.id)" class="seg-actions">
                  <button class="btn small primary" @click="saveEdit(col, seg)">保存</button>
                  <button class="btn small" @click="cancelEdit(seg)">取消</button>
                  <span v-if="errors[seg.id]" class="seg-error">{{ errors[seg.id] }}</span>
                </div>
                <div v-else class="seg-actions">
                  <button class="btn small" @click="startEdit(seg)">编辑</button>
                  <button v-if="seg.desc" class="btn small" @click="toggleDesc(col, seg)">
                    {{ seg.descHidden ? '显示描述' : '隐藏描述' }}
                  </button>
                  <button class="btn small" @click="openPicker(col, seg, 'doc')">关联章节</button>
                  <button class="btn small" @click="openPicker(col, seg, 'person')">关联人物</button>
                  <button v-if="col.kind === 'main'" class="btn small" title="复制此节点之后的文段，生成平行推演分支" @click="createBranchFrom(col, seg)">
                    创建分支
                  </button>
                  <button class="btn small danger" @click="removeSeg(col, seg)">删除</button>
                </div>

                <div v-if="(seg.docLinks || []).length || (seg.personLinks || []).length || branchesFrom(tl, seg.id).length" class="chips">
                  <span
                    v-for="fb in branchesFrom(tl, seg.id)"
                    :key="'b' + fb.id"
                    class="chip fork-chip"
                    title="由该节点分出的推演分支，点击选中查看"
                    @click.stop="activeBranch[tl.id] = fb.id"
                  >
                    <span class="chip-label">⑂ {{ fb.title }}</span>
                  </span>
                  <span
                    v-for="(docId, di) in seg.docLinks"
                    :key="'d' + docId"
                    class="chip chip-doc"
                    title="点击打开该章节"
                    @click="store.focusChild(docId)"
                  >
                    <span class="chip-label">章节 · {{ childTitle(docId) }}</span>
                    <button class="chip-x" title="移除关联" @click.stop="store.removeDocLink(props.article.id, tl.id, seg.id, di, col.branchId)">×</button>
                  </span>
                  <span
                    v-for="(pl, pi) in seg.personLinks"
                    :key="'p' + pi"
                    class="chip chip-person"
                    title="点击打开该人物关系"
                    @click="store.focusChild(pl.relationsId, pl.personId)"
                  >
                    <span class="chip-label">
                      {{ childTitle(pl.relationsId) }} · {{ pl.personId ? personName(pl.relationsId, pl.personId) : '（整个关系图）' }}
                    </span>
                    <button class="chip-x" title="移除关联" @click.stop="store.removePersonLink(props.article.id, tl.id, seg.id, pi, col.branchId)">×</button>
                  </span>
                </div>
              </div>
            </div>

            <div v-if="col.segments.length === 0" class="col-empty">
              {{ col.kind === 'branch' ? '（空分支：可继续推演新建文段，或点 ✕ 一键删除）' : '暂无文段' }}
            </div>
            <button class="btn small add-seg-btn" @click="addSegment(col.tl, col.branchId)">+ 新建文段</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <LinkPicker
    v-if="picker"
    :article="article"
    :mode="picker.mode"
    @close="picker = null"
    @pick-doc="onPickDoc"
    @pick-person="onPickPerson"
  />
</template>
