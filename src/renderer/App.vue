<script setup>
import { ref, computed, TransitionGroup, onMounted, onBeforeUnmount } from 'vue'
import { store, backupPreviewText } from './store'
import ArticleList from './components/ArticleList.vue'
import WorkSpace from './components/WorkSpace.vue'
import InspirationView from './components/InspirationView.vue'
import { toasts, removeToast, toast } from './toast'
import { dialogs, acceptDialog, dismissDialog, uiConfirm, uiAlert } from './dialog'

const saveError = ref('')

// ---------- 软件使用介绍弹窗 ----------
// 内容由主进程菜单单源下发（menu-action 通道带 payload），渲染层只负责展示：
// 自定义弹窗替代系统 dialog —— 竖长格式、高度限制在软件窗口内（内容滚动）、
// 序号标题加粗、章节之间空行分隔
const introOpen = ref(false)
const introData = ref(null)
const INTRO_KEY = 'intro-esc'

// ---------- Bug 解决指引 / 意见反馈渠道弹窗 ----------
// 与「软件介绍」同一套内嵌弹窗（intro-mask / intro-modal）：竖长格式、高度不超过软件窗口、
// 内容超长内部滚动。内容同样由主进程菜单单源下发，渲染层只负责展示；
// 意见反馈弹窗的「复制邮箱」经 IPC 调主进程 clipboard 写入系统剪贴板
const bugOpen = ref(false)
const bugData = ref(null)
const feedbackOpen = ref(false)
const feedbackData = ref(null)

// 浏览器兜底复制：Clipboard API 被安全限制拒绝时用 execCommand('copy')（已弃用但仍可用）
function execCommandCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  // 固定到可视区外避免页面滚动跳动；透明度置 0 防止闪烁
  ta.style.position = 'fixed'
  ta.style.top = '-9999px'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  return ok
}

async function copyFeedbackEmail() {
  const email = feedbackData.value?.email || ''
  if (!email) {
    toast.warn('暂无邮箱信息', '弹窗数据未加载，请重新从菜单打开')
    return
  }
  // 桌面版：IPC 调主进程 clipboard 写入；主进程复制成功后回传 true 作为信号，前端据此弹 Toast
  if (window.electronAPI?.copyText) {
    try {
      const ok = await window.electronAPI.copyText(email)
      if (ok) toast.success('邮箱已复制到剪贴板', email)
      else toast.error('复制失败', '主进程剪贴板写入未确认，请手动选中邮箱复制')
    } catch (err) {
      toast.error('复制失败', err.message || err)
    }
    return
  }
  // 浏览器环境：优先 Clipboard API，被安全限制拒绝时降级 execCommand('copy') 兜底，均给出提示
  try {
    await navigator.clipboard.writeText(email)
    toast.success('邮箱已复制到剪贴板', email)
  } catch {
    if (execCommandCopy(email)) toast.success('邮箱已复制到剪贴板', email)
    else toast.error('复制失败', '浏览器安全限制导致复制失败，请手动选中邮箱复制')
  }
}

// 右下角保存状态指示：editing=编辑中 saving=保存中 saved=已自动保存 busy=正在处理中 idle=隐藏
// setSaveStatus 每次替换 store.saveStatus 对象，必须用 computed 保持响应式
const saveStatus = computed(() => store.saveStatus)
const PHASE_TEXT = {
  editing: '编辑中...',
  saving: '保存中...',
  saved: '已自动保存',
  busy: '正在处理中...'
}
const phaseText = computed(() => PHASE_TEXT[saveStatus.value.phase] || '')

async function saveBackupQuick() {
  const api = window.electronAPI
  if (!api?.saveBackupQuick) {
    toast.warn('当前环境不支持快速保存（请在桌面版中使用）。')
    return
  }
  const res = await api.saveBackupQuick(JSON.parse(JSON.stringify(store.data)))
  if (res?.saved) toast.success('已保存备份', res.path)
  else if (res?.error) toast.error('保存失败', res.error)
}

async function applyBackup(parsed) {
  try {
    if (!parsed || !Array.isArray(parsed.articles)) throw new Error('不是有效的备份数据（缺少 articles）')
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
    toast.success('已按备份修正', snap?.saved ? '导入前快照：' + snap.path : '导入前快照失败：' + (snap?.error || '未知原因') + '，建议先手动备份')
  } catch (err) {
    toast.error('导入失败', err.message || err)
  }
}

// 菜单「导入」：桌面版经主进程对话框（每次触发都稳定响应），浏览器环境回退动态 input
async function importBackup() {
  const api = window.electronAPI
  if (api?.importBackupDialog) {
    const res = await api.importBackupDialog()
    if (!res || res.canceled) return
    if (res.error) {
      toast.error('导入失败', res.error)
      return
    }
    applyBackup(res.data)
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json'
  input.onchange = async () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      applyBackup(JSON.parse(await file.text()))
    } catch (err) {
      uiAlert('导入失败：' + (err.message || err))
    }
  }
  input.click()
}

function onMenuAction(name, payload) {
  if (name === 'save-backup') saveBackupQuick()
  else if (name === 'import-backup') importBackup()
  else if (name === 'show-intro') {
    introData.value = payload || null
    introOpen.value = true
  } else if (name === 'show-bug-guide') {
    bugData.value = payload || null
    bugOpen.value = true
  } else if (name === 'show-feedback') {
    feedbackData.value = payload || null
    feedbackOpen.value = true
  }
}

onMounted(() => {
  window.electronAPI?.onMenuAction?.(onMenuAction)
  // 弹窗打开时 Esc 关闭（挂在 document 上，与编辑器快捷键互不干扰）
  document.addEventListener('keydown', onModalKey)
  // 窗口级 error / unhandledrejection 已统一在渲染层入口 main.js 注册（写日志 + Toast），
  // 此处只保留保存失败的持久顶部横幅，避免同一错误重复记录两条日志
  // 保存失败（磁盘满等）在界面顶部持久提示，避免用户以为已保存
  window.addEventListener('store-save-error', (e) => {
    saveError.value = e.detail || '未知错误'
  })
})

// 任一帮助弹窗（介绍 / Bug 指引 / 意见反馈）打开时 Esc 关闭（挂在 document 上，与编辑器快捷键互不干扰）；
// 自绘确认 / 提示弹窗（uiConfirm / uiAlert）优先于帮助弹窗响应 Esc（栈顶先关）
function onModalKey(e) {
  if (e.key !== 'Escape') return
  if (dialogs.length) {
    dismissDialog(dialogs[dialogs.length - 1].id)
    return
  }
  if (introOpen.value) introOpen.value = false
  else if (bugOpen.value) bugOpen.value = false
  else if (feedbackOpen.value) feedbackOpen.value = false
}

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onModalKey)
})
</script>

<template>
  <div class="app-shell">
    <!-- 工作区内已有带「返回主页」的工具条，顶栏隐藏以让出整屏空间 -->
    <header v-if="store.view !== 'workspace'" class="app-header">
      <div class="brand">
        写作台
        <span class="sub">本地写作 · 文章 / 灵感 / 章节 / 时间轴 / 人物关系</span>
      </div>
      <button v-if="store.view !== 'list'" class="btn small" @click="store.back()">返回主页</button>
    </header>
    <main class="app-main">
      <div v-if="saveError" class="load-error">
        自动保存失败：{{ saveError }}。请检查磁盘空间后，通过「文件 → 保存」手动备份，随后重试操作。
        <button class="btn small" @click="saveError = ''">知道了</button>
      </div>
      <div v-if="store.loadError" class="load-error">本地数据加载异常，已以空数据启动。历史数据可能仍保留在存储中。</div>
      <div v-if="!store.ready" class="empty">加载中...</div>
      <ArticleList v-else-if="store.view === 'list'" />
      <InspirationView v-else-if="store.view === 'inspiration'" />
      <WorkSpace v-else />
    </main>
    <!-- 右下角极简状态指示器：纯展示，pointer-events:none 永不拦截任何点击 -->
    <div class="save-indicator" :data-phase="saveStatus.phase">{{ phaseText }}</div>
    <!-- 全局 Toast 提示栈：替代原生 alert，右上角自动消失，异常详情可展开。
         TransitionGroup 驱动入场 / 退场动画（.toast-enter-* / .toast-leave-*），
         修复旧版 .toast 基础样式 opacity:0 永不恢复导致的"Toast 永久不可见"问题 -->
    <TransitionGroup name="toast" tag="div" class="toast-wrap">
      <div v-for="t in toasts" :key="t.id" class="toast" :class="'toast-' + t.type">
        <div class="toast-title">{{ { error: '出错了', warn: '警告', info: '提示', success: '成功' }[t.type] }}</div>
        <div class="toast-msg">{{ t.message }}</div>
        <div v-if="t.detail" class="toast-detail">{{ t.detail }}</div>
        <div v-if="t.actions?.length" class="toast-actions">
          <button v-for="a in t.actions" :key="a.label" class="toast-action" @click="a.run(t.id)">
            {{ a.label }}
          </button>
        </div>
        <button class="toast-close" @click="removeToast(t.id)">×</button>
      </div>
    </TransitionGroup>

    <!-- 全局确认 / 提示弹窗（uiConfirm / uiAlert）：替代原生 window.confirm / window.alert。
         原生对话框关闭后会吞掉 WebContents 键盘焦点（输入假死的根源），自绘弹窗焦点留在渲染层，
         关闭后由 dialog.js 归还给触发前的元素；danger=删除类操作，确定键警示色 -->
    <Teleport to="body">
      <div
        v-for="d in dialogs"
        :key="d.id"
        class="modal-mask ui-dialog-mask"
        @click.self="dismissDialog(d.id)"
        @keydown.esc="dismissDialog(d.id)"
      >
        <div class="ui-dialog" :class="{ danger: d.danger }">
          <div v-if="d.title" class="ui-dialog-title">{{ d.title }}</div>
          <div class="ui-dialog-msg">{{ d.message }}</div>
          <div class="ui-dialog-actions">
            <button v-if="d.type === 'confirm'" class="btn" @click="dismissDialog(d.id)">{{ d.cancelText }}</button>
            <button class="btn primary" :class="{ 'btn-danger': d.danger }" :data-dialog-primary="d.id" @click="acceptDialog(d.id)">
              {{ d.confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 软件使用介绍弹窗（桌面版菜单「帮助 → 软件介绍」触发）：遮罩层覆盖软件窗口，
         弹窗高度不超过软件可视区，内容超长时内部滚动，始终被软件包裹 -->
    <Teleport to="body">
      <div v-if="introOpen" class="intro-mask" @click.self="introOpen = false">
        <div class="intro-modal">
          <div class="intro-head">
            <b>写作台 使用介绍</b>
            <button class="icon-btn" title="关闭" @click="introOpen = false">✕</button>
          </div>
          <div class="intro-body">
            <div v-if="introData?.lead" class="intro-lead">{{ introData.lead }}</div>
            <div v-if="introData?.lead" class="intro-sep">使用介绍：</div>
            <template v-if="introData?.sections?.length">
              <div v-for="sec in introData.sections" :key="sec.title" class="intro-sec">
                <div class="intro-title">{{ sec.title }}</div>
                <div v-for="(it, i) in sec.items" :key="i" class="intro-item">· {{ it }}</div>
              </div>
            </template>
            <div v-if="introData?.workspaceTop" class="intro-sec">
              <div class="intro-item">{{ introData.workspaceTop }}</div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
    <!-- Bug 解决指引弹窗（桌面版菜单「帮助 → Bug解决指引」触发）：与使用介绍弹窗同一套
         intro-mask / intro-modal 样式，竖长格式、高度不超过软件可视区，内容超长内部滚动 -->
    <Teleport to="body">
      <div v-if="bugOpen" class="intro-mask" @click.self="bugOpen = false">
        <div class="intro-modal">
          <div class="intro-head">
            <b>Bug 解决指引</b>
            <button class="icon-btn" title="关闭" @click="bugOpen = false">✕</button>
          </div>
          <div class="intro-body">
            <div v-if="bugData?.lead" class="intro-lead">{{ bugData.lead }}</div>
            <div v-if="bugData?.lead" class="intro-sep">常见问题：</div>
            <div v-for="sec in bugData?.sections || []" :key="sec.title" class="intro-sec">
              <div class="intro-title">{{ sec.title }}</div>
              <div v-for="(it, i) in sec.items" :key="i" class="intro-item">· {{ it }}</div>
            </div>
          </div>
          <div class="intro-foot">
            <button class="btn small primary" @click="bugOpen = false">知道了</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 意见反馈渠道弹窗（桌面版菜单「帮助 → 意见反馈渠道」触发）：同一套内嵌弹窗样式，
         底部「复制邮箱」经 IPC 写入系统剪贴板 -->
    <Teleport to="body">
      <div v-if="feedbackOpen" class="intro-mask" @click.self="feedbackOpen = false">
        <div class="intro-modal">
          <div class="intro-head">
            <b>意见反馈渠道</b>
            <button class="icon-btn" title="关闭" @click="feedbackOpen = false">✕</button>
          </div>
          <div class="intro-body">
            <div v-if="feedbackData?.lead" class="intro-lead">{{ feedbackData.lead }}</div>
            <div class="intro-sec">
              <div class="intro-email">{{ feedbackData?.email }}</div>
            </div>
          </div>
          <div class="intro-foot">
            <button class="btn small" @click="copyFeedbackEmail">复制邮箱</button>
            <button class="btn small primary" @click="feedbackOpen = false">关闭</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
