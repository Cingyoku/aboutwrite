<script setup>
// 空状态章节引导：文案虚框 + 中央目录弹框。
// 独立封装约定：弹框开关（open）等状态全部组件私有，样式全部 scoped，
// 仅通过 props.docs（只读）与 emit('select') 与外界交互——整体删除即可回退，
// 不涉及 store 写操作，不影响人物关系 / 时间轴等任何其他功能
import { ref, onMounted, onBeforeUnmount } from 'vue'

const props = defineProps({
  docs: { type: Array, default: () => [] }
})

const emit = defineEmits(['select'])

const open = ref(false)

function pick(d) {
  open.value = false
  emit('select', d.id)
}

function onKey(e) {
  if (e.key === 'Escape') open.value = false
}

onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="doc-empty doc-empty-guide" title="点击打开目录" @click="open = true">
    暂无打开的章节：请点击此处 / 「目录」选择，或新建章节
  </div>

  <Teleport to="body">
    <div v-if="open" class="deg-mask" @click.self="open = false">
      <div class="deg-modal">
        <div class="deg-head">
          <b>选择章节</b>
          <button class="icon-btn" title="关闭" @click="open = false">✕</button>
        </div>
        <div v-if="docs.length === 0" class="deg-none">（本文章暂无章节，请先在左侧「章节」列头点击「+ 新建」）</div>
        <div v-else class="deg-list">
          <button v-for="d in docs" :key="d.id" class="deg-item" @click="pick(d)">
            {{ d.title || '（未命名章节）' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.doc-empty-guide { cursor: pointer; transition: border-color 0.15s, color 0.15s; }
.doc-empty-guide:hover { border-color: var(--accent); color: var(--text, #374151); }

.deg-mask {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}

.deg-modal {
  width: 420px;
  max-width: 86vw;
  max-height: 60vh;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(15, 23, 42, 0.25);
  overflow: hidden;
}

.deg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.deg-list {
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.deg-item {
  text-align: left;
  padding: 9px 12px;
  border-radius: 8px;
  background: transparent;
  border: none;
  cursor: pointer;
  font-size: 13px;
  color: inherit;
}

.deg-item:hover { background: var(--card-hi); }

.deg-none {
  padding: 24px 16px;
  color: var(--muted);
  text-align: center;
  font-size: 12px;
}
</style>
