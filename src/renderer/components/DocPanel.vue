<script setup>
import { ref, reactive, computed } from 'vue'
import { store, countWords } from '../store'
import { exportChapters } from '../export'
import { uiConfirm, uiAlert } from '../dialog'
import RichEditor from './RichEditor.vue'
import DocEmptyGuide from './DocEmptyGuide.vue'

const props = defineProps({
  article: { type: Object, required: true },
  expanded: { type: Object, required: true },
  // 目录 / 新建 / 跳转选中的章节：章节列仅展示这一张正文卡片
  activeDocId: { type: String, default: null },
  exportOpen: { type: Boolean, default: false }
})

const emit = defineEmits(['close-export', 'close-doc', 'pick-doc'])

const allDocs = computed(() => props.article.children.filter((c) => c.type === 'doc'))
// 未创建章节或未在目录中选中时，章节列显示为空
const active = computed(() => allDocs.value.find((d) => d.id === props.activeDocId) || null)
const fmt = computed(() => props.article.docFormat)

function wc(d) {
  return countWords(d.content)
}

// 关闭卡片只是关闭页面（取消选中），章节仍保留在目录中，属非删除操作
function closeCard() {
  emit('close-doc')
}

async function remove(child) {
  if (!(await uiConfirm(`删除章节「${child.title || '未命名'}」？已建立的时间轴关联将一并解除。`, { danger: true }))) return
  props.expanded.delete(child.id)
  store.removeChild(props.article.id, child.id)
  if (child.id === props.activeDocId) emit('close-doc')
}

const scope = ref('all')
const picked = reactive(new Set())
const format = ref('rtf')
const exporting = ref(false)

function togglePick(id) {
  if (picked.has(id)) picked.delete(id)
  else picked.add(id)
}

async function doExport() {
  let list = allDocs.value
  if (scope.value === 'pick') {
    list = allDocs.value.filter((d) => picked.has(d.id))
    if (!list.length) {
      uiAlert('请至少勾选一个章节')
      return
    }
  }
  const baseName = list.length === 1 ? list[0].title || '章节' : `${props.article.title}-章节合集`
  exporting.value = true
  try {
    await exportChapters(list, format.value, baseName, props.article.docFormat)
    emit('close-export')
  } catch (err) {
    uiAlert('导出失败：' + (err.message || err))
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div v-if="active" class="child-card expanded" :data-child-id="active.id">
    <div class="child-head">
      <input class="child-title" v-model="active.title" placeholder="章节标题" />
      <span class="word-badge" :title="`当前章节字数：${wc(active)}`">{{ wc(active) }} 字</span>
      <button class="icon-btn danger" title="删除章节" @click="remove(active)">
        <!-- Lucide trash-2：带盖 + 提手 + 圆角桶身 + 两条内纹竖线的经典垃圾桶 -->
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /><line x1="10" x2="10" y1="11" y2="17" /><line x1="14" x2="14" y1="11" y2="17" /></svg>
      </button>
      <button class="icon-btn" title="关闭卡片（章节保留在目录中）" @click="closeCard">✕</button>
    </div>
    <div class="child-body">
      <RichEditor
        v-model="active.content"
        :font-size="fmt.fontSize"
        :indent="fmt.indent"
        :typewriter="fmt.typewriter"
        f11-fullscreen
        placeholder="自由书写..."
      />
    </div>
  </div>
  <!-- 空状态引导独立封装：虚框点击打开中央目录弹框，选中后经 pick-doc 链回 WorkSpace；
       后续若需回退此功能，移除本组件并恢复静态文案即可，不涉及任何全局状态 -->
  <DocEmptyGuide v-else :docs="allDocs" @select="emit('pick-doc', $event)" />

  <div v-if="exportOpen" class="export-panel">
    <div class="exp-scope">
      <label class="exp-opt"><input type="radio" value="all" v-model="scope" /> 全部文本窗口</label>
      <label class="exp-opt"><input type="radio" value="pick" v-model="scope" /> 指定文本窗口</label>
    </div>
    <div v-if="scope === 'pick'" class="exp-list">
      <label v-for="d in allDocs" :key="d.id" class="exp-opt">
        <input type="checkbox" :checked="picked.has(d.id)" @change="togglePick(d.id)" />
        {{ d.title || '（未命名章节）' }}
        <span class="exp-sub">{{ wc(d) }} 字</span>
      </label>
    </div>
    <div class="exp-fmt">
      <label class="fmt-item">
        格式
        <select v-model="format">
          <option value="md">.md</option>
          <option value="rtf">.rtf</option>
          <option value="png">.png</option>
        </select>
      </label>
      <button class="btn small primary" :disabled="exporting" @click="doExport">
        {{ exporting ? '导出中...' : '确认导出' }}
      </button>
    </div>
    <div v-if="allDocs.length === 0" class="exp-sub">暂无章节</div>
  </div>
</template>
