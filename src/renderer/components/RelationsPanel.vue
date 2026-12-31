<script setup>
import { computed } from 'vue'
import { store } from '../store'
import { uiConfirm } from '../dialog'
import RelationsCard from './RelationsCard.vue'

const props = defineProps({
  article: { type: Object, required: true },
  expanded: { type: Object, required: true }
})

const rels = computed(() => props.article.children.filter((c) => c.type === 'relations'))

function toggle(id) {
  if (props.expanded.has(id)) props.expanded.delete(id)
  else props.expanded.add(id)
}

async function remove(child) {
  if (!(await uiConfirm(`删除人物关系「${child.title}」？已建立的时间轴关联将一并解除。`, { danger: true }))) return
  props.expanded.delete(child.id)
  store.removeChild(props.article.id, child.id)
}

// 图谱标题不可为空：失焦（含回车触发失焦）时空标题回填默认「人物关系」；
// v-model 程序赋值不触发 input 事件，需显式 touch 落盘；normalize 的回填仅作旧数据兜底
function guardTitle(r) {
  if (!r.title || !r.title.trim()) {
    r.title = '人物关系'
    store.touch()
  }
}
</script>

<template>
  <div
    v-for="r in rels"
    :key="r.id"
    class="child-card"
    :class="{ expanded: expanded.has(r.id) }"
    :data-child-id="r.id"
  >
    <div class="child-head" @click="toggle(r.id)">
      <span class="chev">
        <!-- Lucide chevron-down / chevron-right：标准折叠指示图标 -->
        <svg v-if="expanded.has(r.id)" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        <svg v-else viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
      </span>
      <input
        class="child-title"
        v-model="r.title"
        placeholder="人物关系"
        title="图谱标题不可为空，清空后失焦将回填默认名"
        @click.stop
        @keyup.enter="$event.target.blur()"
        @blur="guardTitle(r)"
      />
      <button class="icon-btn danger" title="删除人物关系" @click.stop="remove(r)">✕</button>
    </div>
    <div v-if="expanded.has(r.id)" class="child-body">
      <RelationsCard :article="article" :rel="r" />
    </div>
  </div>
</template>
