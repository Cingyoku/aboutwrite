<script setup>
import { ref, reactive, computed } from 'vue'
import { store, countWords, backupPreviewText } from '../store'
import { htmlToPlain, buildArticleRtf, buildInspirationRtf, saveFiles } from '../export'
import { buildSampleData } from '../sampleData'
import { uiConfirm, uiAlert } from '../dialog'
import StatsPanel from './StatsPanel.vue'

const title = ref('')
const inspTitle = ref('')

function create() {
  const t = title.value.trim()
  if (!t) return
  store.createArticle(t)
  title.value = ''
}

async function del(article) {
  if (!(await uiConfirm(`删除文章「${article.title}」？其下全部子项目与文段将一并删除。`, { danger: true }))) return
  store.deleteArticle(article.id)
}

function createInsp() {
  // 标题留空也可新建，store 层默认命名为「未命名灵感」
  store.createInspiration(inspTitle.value.trim())
  inspTitle.value = ''
}

async function delInsp(insp) {
  if (!(await uiConfirm(`删除灵感「${insp.title || '未命名灵感'}」？`, { danger: true }))) return
  store.deleteInspiration(insp.id)
}

// 批量模式：del=批量删除 / exp=批量导出，二者互斥，进入一个自动退出另一个
const mode = ref('')
const batchMode = computed(() => mode.value !== '')
const pickedA = reactive(new Set())
const pickedI = reactive(new Set())

const pickedCount = computed(() => pickedA.size + pickedI.size)
const totalCount = computed(() => store.data.articles.length + store.data.inspirations.length)

function toggleDel() {
  mode.value = mode.value === 'del' ? '' : 'del'
  clearSel()
}

function toggleExp() {
  mode.value = mode.value === 'exp' ? '' : 'exp'
  clearSel()
}

function toggleA(id) {
  if (pickedA.has(id)) pickedA.delete(id)
  else pickedA.add(id)
}

function toggleI(id) {
  if (pickedI.has(id)) pickedI.delete(id)
  else pickedI.add(id)
}

function selectAll() {
  store.data.articles.forEach((a) => pickedA.add(a.id))
  store.data.inspirations.forEach((i) => pickedI.add(i.id))
}

function clearSel() {
  pickedA.clear()
  pickedI.clear()
}

async function delPicked() {
  if (!pickedCount.value) return
  if (!(await uiConfirm(`删除所选的 ${pickedCount.value} 项？文章及其全部子项目与文段将一并删除。`, { danger: true }))) return
  for (const id of pickedA) store.deleteArticle(id)
  for (const id of pickedI) store.deleteInspiration(id)
  clearSel()
}

function previewOf(content) {
  return htmlToPlain(content)
}

// ---------- 批量导出：勾选的每个文章 / 灵感分别导出为独立 .rtf ----------
function sanitizeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名'
}

const exporting = ref(false)

async function exportPicked() {
  if (!pickedCount.value || exporting.value) return
  exporting.value = true
  try {
    const files = []
    for (const id of pickedA) {
      const a = store.data.articles.find((x) => x.id === id)
      if (!a) continue
      try {
        files.push({ name: `${sanitizeName(a.title)}.rtf`, data: buildArticleRtf(a), mime: 'application/rtf' })
      } catch (err) {
        // 空文章无可导出内容，跳过
      }
    }
    for (const id of pickedI) {
      const i = store.data.inspirations.find((x) => x.id === id)
      if (!i) continue
      files.push({ name: `${sanitizeName(i.title || '未命名灵感')}.rtf`, data: buildInspirationRtf(i), mime: 'application/rtf' })
    }
    if (!files.length) {
      uiAlert('所选项目都没有可导出的内容')
      return
    }
    const res = await saveFiles(files)
    if (res?.saved && res.paths?.length) {
      uiAlert(`已导出 ${res.paths.length} 个 .rtf 文件到：${res.folder}`)
      clearSel()
    } else if (res?.canceled) {
      // 用户取消选择文件夹
    } else if (res?.error) {
      uiAlert('导出失败：' + res.error)
    }
  } catch (err) {
    uiAlert('导出失败：' + (err.message || err))
  } finally {
    exporting.value = false
  }
}

// ---------- 本地导入：读取备份 .json 恢复数据 ----------
const importInput = ref(null)
const importMsg = ref('')
const importErr = ref(false)

function pickImport() {
  importInput.value?.click()
}

// 同 id 时间轴 / 人物关系（含阵营）冲突：弹出逐项选择界面，由用户决定覆盖或保留现有
const conflictState = ref(null)

function openConflictModal(parsed, conflicts) {
  const choices = {}
  for (const c of conflicts) choices[c.id] = 'keep'
  conflictState.value = {
    parsed,
    conflicts,
    choices,
    pv: backupPreviewText(store.backupPreview(parsed))
  }
}

function cancelConflictImport() {
  conflictState.value = null
}

async function confirmConflictImport() {
  const st = conflictState.value
  if (!st) return
  const keepIds = new Set(st.conflicts.filter((c) => st.choices[c.id] === 'keep').map((c) => c.id))
  conflictState.value = null
  try {
    // 导入前自动快照：导入结果不满意时可从该快照回退
    const snap = await window.electronAPI?.preImportBackup?.(JSON.parse(JSON.stringify(store.data)))
    store.mergeBackup(st.parsed, keepIds)
    importMsg.value = snap?.saved
      ? `已按备份修正（导入前快照：${snap.path}）`
      : '已按备份修正（导入前快照不可用，当前环境可能非桌面版）'
    importErr.value = false
  } catch (err) {
    importErr.value = true
    importMsg.value = '导入失败：' + (err.message || err)
  }
}

function onImportFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  importMsg.value = ''
  importErr.value = false
  const reader = new FileReader()
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(String(reader.result || ''))
      if (!parsed || !Array.isArray(parsed.articles)) throw new Error('不是有效的备份数据（缺少 articles）')
      // 同 id 时间轴 / 人物关系冲突存在时进入逐项选择；其余情况沿用原有确认框
      const conflicts = store.backupConflicts(parsed)
      if (conflicts.length) {
        openConflictModal(parsed, conflicts)
        return
      }
      const pv = store.backupPreview(parsed)
      if (
        !(await uiConfirm(
          `导入该备份仅修正备份涉及的内容（同 id 以备份为准，备份独有的补入），导出后新增的文章、灵感与章节将保留不变。\n\n${backupPreviewText(pv)}\n\n确定继续？`
        ))
      )
        return
      // 导入前自动快照：导入结果不满意时可从该快照回退
      const snap = await window.electronAPI?.preImportBackup?.(JSON.parse(JSON.stringify(store.data)))
      store.mergeBackup(parsed)
      importMsg.value = snap?.saved
        ? `已按备份修正（导入前快照：${snap.path}）`
        : '已按备份修正（导入前快照不可用，当前环境可能非桌面版）'
    } catch (err) {
      importErr.value = true
      importMsg.value = '导入失败：' + (err.message || err)
    }
  }
  reader.onerror = () => {
    importErr.value = true
    importMsg.value = '导入失败：无法读取文件'
  }
  reader.readAsText(file, 'utf-8')
}

// ---------- 回收站：显示 / 恢复 / 彻底删除 ----------
const trashOpen = ref(false)
const trashEntries = computed(() => store.data.trash || [])

function trashTitle(t) {
  const kindLabel = t.kind === 'article' ? '文章' : t.kind === 'inspiration' ? '灵感' : '子项'
  return `${t.item?.title || '未命名'}（${kindLabel}${t.kind === 'child' && t.articleTitle ? ' · 来自' + t.articleTitle : ''}）`
}

function restoreTrash(t) {
  const res = store.restoreTrash(t.id)
  if (!res) uiAlert('无法恢复：该子项所属文章已被彻底删除。')
}

async function deleteTrashEntry(t) {
  if (!(await uiConfirm(`彻底删除「${trashTitle(t)}」？此操作不可撤销。`, { danger: true }))) return
  store.deleteTrashEntry(t.id)
}

async function emptyTrash() {
  if (!trashEntries.value.length) return
  if (!(await uiConfirm(`清空回收站（${trashEntries.value.length} 项）？此操作不可撤销。`, { danger: true }))) return
  store.emptyTrash()
}

// ---------- 示例作品：一键生成含章节、人物关系与时间轴的样例 ----------
async function loadSample() {
  if (!(await uiConfirm('载入示例作品？将创建一篇含章节、人物关系与时间轴的示例文章，可随时删除。'))) return
  store.loadSample(buildSampleData())
}

const backuping = ref(false)
const backupMsg = ref('')
const backupErr = ref(false)

async function saveBackup() {
  if (backuping.value) return
  backuping.value = true
  backupMsg.value = ''
  backupErr.value = false
  try {
    const api = window.electronAPI
    if (!api?.saveBackup) {
      backupErr.value = true
      backupMsg.value = '当前环境不支持本地备份（请在桌面版中使用）。'
      return
    }
    const res = await api.saveBackup(JSON.parse(JSON.stringify(store.data)))
    if (res?.saved) {
      backupMsg.value = `已备份：${res.path}`
    } else if (res?.canceled) {
      backupMsg.value = ''
    } else {
      backupErr.value = true
      backupMsg.value = `备份失败：${res?.error || '未知错误'}`
    }
  } catch (err) {
    backupErr.value = true
    backupMsg.value = `备份失败：${err?.message || err}`
  } finally {
    backuping.value = false
  }
}

function fmtDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
</script>

<template>
  <div class="list-page">
    <div class="list-main">
      <div class="list-head">
        <h1>我的文章</h1>
        <div class="create-row">
          <input v-model="title" placeholder="输入文章标题，回车或点击按钮创建" @keyup.enter="create" />
          <button class="btn primary" @click="create">新建文章</button>
          <button class="btn" @click="loadSample">载入示例作品</button>
        </div>
      </div>

      <div v-if="store.data.articles.length === 0" class="empty">还没有文章。输入标题创建第一篇，文章下可以挂载章节、时间轴与人物关系。</div>

      <div class="article-grid">
        <div
          v-for="a in store.data.articles"
          :key="a.id"
          class="article-card"
          :class="{ picked: batchMode && pickedA.has(a.id) }"
          @click="batchMode ? toggleA(a.id) : store.openArticle(a.id)"
        >
          <label v-if="batchMode" class="pick-box" @click.stop>
            <input type="checkbox" :checked="pickedA.has(a.id)" @change="toggleA(a.id)" />
          </label>
          <div class="a-title">{{ a.title }}</div>
          <div class="a-meta">
            <span>{{ a.children.length }} 个子项目</span>
            <span>{{ fmtDate(a.updatedAt) }}</span>
          </div>
          <div class="a-actions" @click.stop>
            <button class="btn small" @click="store.openArticle(a.id)">打开</button>
            <button class="btn small danger" @click="del(a)">删除</button>
          </div>
        </div>
      </div>

      <div class="home-section">
        <div class="list-head insp-head">
          <h1>我的灵感</h1>
          <div class="create-row">
            <input v-model="inspTitle" placeholder="记录一个灵感，回车快速保存" @keyup.enter="createInsp" />
            <button class="btn primary" @click="createInsp">+ 新建灵感</button>
          </div>
        </div>

        <div v-if="store.data.inspirations.length === 0" class="empty slim">
          还没有灵感。随时记下突发的想法、点子与素材，它们会以卡片网格保存在这里，点击卡片即可展开编辑。
        </div>

        <div class="insp-grid">
          <div
            v-for="i in store.data.inspirations"
            :key="i.id"
            class="insp-card"
            :class="{ picked: batchMode && pickedI.has(i.id) }"
            @click="batchMode ? toggleI(i.id) : store.openInspiration(i.id)"
          >
            <label v-if="batchMode" class="pick-box" @click.stop>
              <input type="checkbox" :checked="pickedI.has(i.id)" @change="toggleI(i.id)" />
            </label>
            <div class="a-title">{{ i.title || '（未命名灵感）' }}</div>
            <div class="insp-preview" :class="{ blank: !previewOf(i.content) }">
              {{ previewOf(i.content) || '（点击卡片记录内容）' }}
            </div>
            <div class="a-meta">
              <span>{{ countWords(i.content) }} 字</span>
              <span>{{ fmtDate(i.updatedAt) }}</span>
            </div>
            <div class="a-actions" @click.stop>
              <button class="btn small" @click="store.openInspiration(i.id)">编辑</button>
              <button class="btn small danger" @click="delInsp(i)">删除</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <aside class="batch-rail">
      <div class="rail-row">
        <div class="rail-block">
          <div class="rail-head">
            <div class="rail-title">批量删除</div>
            <button
              class="head-plus"
              :class="{ on: mode === 'del' }"
              :title="mode === 'del' ? '退出批量模式' : '进入批量删除'"
              @click="toggleDel"
            >+</button>
          </div>
          <template v-if="mode === 'del'">
            <div class="rail-count">已选 {{ pickedCount }} / {{ totalCount }} 项</div>
            <button class="btn small" :disabled="totalCount === 0" @click="selectAll">全选</button>
            <button class="btn small" :disabled="pickedCount === 0" @click="clearSel">清空选择</button>
            <button class="btn small danger" :disabled="pickedCount === 0" @click="delPicked">删除所选</button>
          </template>
        </div>

        <div class="rail-block">
          <div class="rail-head">
            <div class="rail-title">批量导出</div>
            <button
              class="head-plus"
              :class="{ on: mode === 'exp' }"
              :title="mode === 'exp' ? '退出批量模式' : '进入批量导出'"
              @click="toggleExp"
            >+</button>
          </div>
          <template v-if="mode === 'exp'">
            <div class="rail-count">已选 {{ pickedCount }} 项</div>
            <button class="btn small primary" :disabled="pickedCount === 0 || exporting" @click="exportPicked">
              {{ exporting ? '导出中…' : '导出所选 (.rtf)' }}
            </button>
          </template>
        </div>
      </div>

      <div class="rail-row">
        <div class="rail-block grow">
          <div class="rail-title">回收站{{ trashEntries.length ? `（${trashEntries.length}）` : '' }}</div>
          <template v-if="trashEntries.length">
            <button class="btn small" @click="trashOpen = !trashOpen">{{ trashOpen ? '收起列表' : '展开列表' }}</button>
            <div v-if="trashOpen" class="trash-list">
              <div v-for="t in trashEntries" :key="t.id" class="trash-item">
                <div class="trash-info">
                  <span class="trash-name" :title="trashTitle(t)">{{ trashTitle(t) }}</span>
                  <span class="trash-date">{{ fmtDate(t.deletedAt) }}</span>
                </div>
                <div class="trash-actions">
                  <button class="btn small" @click="restoreTrash(t)">恢复</button>
                  <button class="btn small danger" @click="deleteTrashEntry(t)">彻底删除</button>
                </div>
              </div>
            </div>
            <button class="btn small danger" @click="emptyTrash">清空回收站</button>
            <div class="rail-note">回收站内容保留 30 天，之后自动清除。</div>
          </template>
          <div v-else class="rail-note">回收站为空。删除的文章、灵感与章节会先进入这里。</div>
        </div>
      </div>

      <div class="rail-row">
        <div class="rail-block">
          <div class="rail-title">本地备份</div>
          <button class="btn small" :disabled="backuping" @click="saveBackup">
            {{ backuping ? '备份中…' : '选择文件夹并备份' }}
          </button>
          <div v-if="backupMsg" class="rail-note" :class="{ err: backupErr }">{{ backupMsg }}</div>
        </div>

        <div class="rail-block">
          <div class="rail-title">本地导入</div>
          <button class="btn small" @click="pickImport">选择 .json 文件导入</button>
          <input
            ref="importInput"
            type="file"
            accept=".json"
            style="display: none"
            @change="onImportFile"
          />
          <div v-if="importMsg" class="rail-note" :class="{ err: importErr }">{{ importMsg }}</div>
        </div>
      </div>

      <div class="rail-block grow">
        <div class="rail-title">数据统计</div>
        <StatsPanel />
      </div>
    </aside>

    <!-- 导入冲突确认：同 id 时间轴 / 人物关系（含阵营）逐项选择「保留现有 / 使用导入」 -->
    <div v-if="conflictState" class="imp-mask" @click.self="cancelConflictImport">
      <div class="imp-modal">
        <div class="imp-title">发现导入冲突</div>
        <p class="imp-sub">
          备份中有 {{ conflictState.conflicts.length }} 个同 ID 的时间轴 / 人物关系（含阵营）与当前数据冲突，请逐项选择处理方式。
          其余内容按「同 id 以备份为准，备份独有的补入」合并，导出后新增的内容保留不变。
        </p>
        <div class="imp-list">
          <div v-for="c in conflictState.conflicts" :key="c.id" class="imp-row">
            <span class="imp-name">{{ c.type === 'timeline' ? '时间轴' : '人物关系' }}：{{ c.title || '未命名' }}</span>
            <label class="imp-opt">
              <input type="radio" value="keep" v-model="conflictState.choices[c.id]" /> 保留现有
            </label>
            <label class="imp-opt">
              <input type="radio" value="use" v-model="conflictState.choices[c.id]" /> 使用导入
            </label>
          </div>
        </div>
        <div class="imp-actions">
          <button class="btn" @click="cancelConflictImport">取消</button>
          <button class="btn primary" @click="confirmConflictImport">确认导入</button>
        </div>
      </div>
    </div>
  </div>
</template>
