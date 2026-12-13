<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { sanitizeHtml } from '../sanitize'

const props = defineProps({
  modelValue: { type: String, default: '' },
  fontSize: { type: Number, default: 16 },
  indent: { type: Boolean, default: true },
  placeholder: { type: String, default: '' },
  // F11 全屏开关：仅章节文本窗口启用，灵感编辑器等保持关闭
  f11Fullscreen: { type: Boolean, default: false },
  // 打字机模式：仅章节文本窗口启用（灵感小浮窗无需）
  typewriter: { type: Boolean, default: false }
})

const emit = defineEmits(['update:modelValue'])

const el = ref(null)

// 输入法组合中不向 store 同步：拼音选词的每个按键若触发全链路响应式更新，
// 会拖慢候选词选择造成输入不灵敏；组合结束后统一同步一次
let composing = false

function onInput() {
  if (composing) return
  // 直接上抛原始 innerHTML：消毒移到边界（粘贴 / 外部写入），
  // 每键对整章跑 DOMPurify 全文解析是长篇输入卡死的元凶（百万字 ≈ 每键 0.5~2s 阻塞）
  emit('update:modelValue', el.value.innerHTML)
  resumeTypewriter()
}

function onCompositionStart() {
  composing = true
}

function onCompositionEnd() {
  composing = false
  emit('update:modelValue', el.value.innerHTML)
  resumeTypewriter()
}

// 失焦兜底重置组合状态：个别场景下 compositionend 事件丢失（如组合中直接点击别处），
// composing 卡在 true 会导致后续所有输入被忽略，表现为「无法输入」
function onBlur() {
  if (composing) {
    composing = false
    emit('update:modelValue', el.value.innerHTML)
  }
}

// ---------- 打字机模式 ----------
// 边界条件（按需求约定）：
// 1. 安全区不干预：文字内容总高不足容器一半时，光标正常走位，避免顶部/底部大片空白
// 2. 锁定中心：进入锁定态后每次输入把光标行锚定在视口 40% 处（正中偏上 20%）；
//    第一次输入即锁定（无「警戒线」延迟），杜绝「Word 式只在底部推页」的中间态
// 3. 手动优先：滚轮翻看时暂停吸附；输入或点击正文立即解除暂停并回到锁定态
// 4. 开关控制：关闭即完全停用；重新打开后等下一次输入自然吸附
//
// 稳定性说明：旧版用 scroll 事件 + 60ms 定时器区分程序/手动滚动，存在竞态——
// scroll 事件晚到会被误判为手动滚动，吸附永久失效（表现为需反复开关才能恢复）；
// 现在滚动来源只有滚轮一个入口，输入/点击无条件解除暂停，状态机无卡死路径。
// 编辑器自身即滚动容器（.rich-editor 带 overflow-y:auto），scrollTop 计算始终有效；
// 视口变化（拖列宽/全屏切换/窗口缩放）经 ResizeObserver 重新测量吸附。
const CENTER_RATIO = 0.4

let locked = false
let manualScrolling = false
let rafPending = false
let resizeObs = null

function onManualWheel() {
  manualScrolling = true
}

// 手动优先的恢复入口：点击正文 = 回到编辑位置，直接进入锁定态
function onEditorDown() {
  if (!props.typewriter) return
  manualScrolling = false
  locked = true
}

// 输入 = 用户回到编辑流：解除手动暂停并锁定（打字机吸附与输入同步生效）
function resumeTypewriter() {
  manualScrolling = false
  locked = true
  queueTypewriter()
}

function queueTypewriter() {
  if (!props.typewriter || !el.value || rafPending) return
  rafPending = true
  requestAnimationFrame(() => {
    rafPending = false
    typewriterScroll()
  })
}

function typewriterScroll() {
  const editor = el.value
  if (!props.typewriter || manualScrolling || !locked || !editor) return
  const sel = window.getSelection()
  if (!sel?.rangeCount || !editor.contains(sel.anchorNode)) return
  const range = sel.getRangeAt(0)
  const editorRect = editor.getBoundingClientRect()
  // 安全区：内容总高不足容器一半时不干预（用 Range 量高，纯文本 / 无 <p> 结构同样有效）
  const measure = document.createRange()
  measure.selectNodeContents(editor)
  const contentH = measure.getBoundingClientRect().height
  if (contentH < editorRect.height / 2) return
  // 光标行定位（分层兜底，任一结构都拿得到几何）：
  // 1) 光标所在块级元素（p/li/标题）；2) 折叠 range 自身 rects（Chromium 返回光标位置零宽矩形）；
  // 3) 光标文本节点的 rects。旧版只认 closest('p') + firstElementChild，
  // 首段无 <p> 包裹时全部短路 return，吸附失效退化成浏览器原生推页
  let node = range.startContainer
  if (node.nodeType === Node.TEXT_NODE) node = node.parentNode
  let lineRect = null
  const block = node?.closest?.('p, li, h1, h2, h3, h4')
  if (block && block !== editor && editor.contains(block)) {
    lineRect = block.getBoundingClientRect()
  }
  if (!lineRect) {
    const rects = range.getClientRects()
    if (rects.length) lineRect = rects[0]
  }
  if (!lineRect && node?.nodeType === Node.TEXT_NODE) {
    const tr = node.getClientRects()
    if (tr.length) lineRect = tr[tr.length - 1]
  }
  if (!lineRect) return
  // 强制居中：光标行绝对 Y - 容器高度 × 比例（0.4 = 正中偏上 20%）直接设 scrollTop。
  // 用 scrollTop 计算而不用 scrollIntoView：编辑器嵌在多层 flex 容器中，
  // scrollIntoView 可能连带滚动外层容器（列体 / 侧栏），行为不可控
  const pos = lineRect.top + lineRect.height / 2 - editorRect.top
  const delta = pos - editorRect.height * CENTER_RATIO
  if (Math.abs(delta) < 1) return
  editor.scrollTop += delta
}

// 开关切换：开启后等下一次输入自然吸附；关闭即完全停用并复位状态机
watch(
  () => props.typewriter,
  (on) => {
    if (!on) {
      locked = false
      manualScrolling = false
      return
    }
    queueTypewriter()
  }
)

onBeforeUnmount(() => {
  resizeObs?.disconnect()
})

// 粘贴是唯一把外部 HTML 注入编辑器的入口：只对剪贴板片段消毒（毫秒级），
// 替代旧版对整章全文的消毒；纯文本粘贴走浏览器默认路径
function onPaste(e) {
  const html = e.clipboardData?.getData('text/html')
  if (!html) return
  e.preventDefault()
  const clean = sanitizeHtml(html)
  try {
    document.execCommand('insertHTML', false, clean)
  } catch (err) {
    el.value.innerHTML = sanitizeHtml(el.value.innerHTML + clean)
  }
  onInput()
}

// 编辑状态（焦点位于编辑器内）下按 F11：本窗口进入全屏，再次按下或 Esc 退出
function toggleFullscreen() {
  if (document.fullscreenElement === el.value) {
    document.exitFullscreen?.()
  } else if (!document.fullscreenElement) {
    el.value?.requestFullscreen?.().catch(() => {})
  }
}

function onKeydown(e) {
  if (e.key === 'F11') {
    if (props.f11Fullscreen) {
      e.preventDefault()
      toggleFullscreen()
    }
    return
  }
  if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return
  e.preventDefault()
  try {
    document.execCommand('insertParagraph', false, null)
    if (props.indent) {
      document.execCommand('insertText', false, '\u3000\u3000')
    }
  } catch (err) {
    el.value.innerHTML += '<p></p>'
  }
  onInput()
}

watch(
  () => props.modelValue,
  (nv) => {
    // 自有输入的回环（emit 原始 innerHTML 后 prop 原样回来）与当前 DOM 逐字节一致，直接跳过，
    // 既避免打断光标也避免重复消毒；仅外部写入（导入备份 / 旧数据）才消毒并替换 DOM
    if (!el.value || nv === el.value.innerHTML) return
    el.value.innerHTML = sanitizeHtml(nv)
  }
)

onMounted(() => {
  try {
    document.execCommand('defaultParagraphSeparator', false, 'p')
  } catch (err) {
    /* noop */
  }
  el.value.innerHTML = sanitizeHtml(props.modelValue)
  // 视口尺寸变化（拖列宽 / 全屏切换 / 窗口缩放）后重新测量：锁定态下保持光标行居中
  resizeObs = new ResizeObserver(() => queueTypewriter())
  resizeObs.observe(el.value)
})
</script>

<template>
  <div
    ref="el"
    class="rich-editor"
    :class="{ 'indent-on': indent }"
    :style="{ fontSize: fontSize + 'px' }"
    contenteditable="true"
    :data-placeholder="placeholder"
    @input="onInput"
    @compositionstart="onCompositionStart"
    @compositionend="onCompositionEnd"
    @wheel="onManualWheel"
    @mousedown="onEditorDown"
    @blur="onBlur"
    @keydown="onKeydown"
    @paste="onPaste"
  ></div>
</template>

<style scoped>
.rich-editor {
  width: 100%;
  min-height: 220px;
  max-height: 480px;
  overflow-y: auto;
  background: var(--bg);
  /* 白纸风格：静默时仅留一道虚影轮廓（比常规边框浅得多），聚焦时才浮现柔和提示 */
  border: 1px solid #f1f3f5;
  border-radius: 6px;
  padding: 10px 12px;
  line-height: 1.85;
  outline: none;
  word-break: break-word;
}
.rich-editor:focus { border-color: rgba(37, 99, 235, 0.35); }
.rich-editor p { margin: 0; }
.rich-editor:empty::before { content: attr(data-placeholder); color: var(--muted); }
.rich-editor:fullscreen {
  max-height: none;
  border: none;
  border-radius: 0;
  padding: 10vh 14vw;
  font-size: 18px;
}
</style>
