import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'
import { store, setSaveStatus } from './store'
import { toast, removeToast } from './toast'

store.init()

let lastEditor = null
document.addEventListener('focusin', (e) => {
  const t = e.target
  if (t.closest?.('.rich-editor')) lastEditor = t.closest('.rich-editor')
  else if (t.matches?.('textarea')) lastEditor = t
})

// ---------- 焦点抢救（局部输入假死：按钮能点但输入框无光标） ----------
// 点击落在可编辑区域却因异常未获焦时，强制把焦点还给该输入框；requestAnimationFrame
// 延后一帧执行，避免与浏览器原生的 mousedown 焦点逻辑打架
document.addEventListener(
  'click',
  (e) => {
    const t = e.target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
    if (!t || t.disabled || t.readOnly) return
    requestAnimationFrame(() => {
      try {
        t.focus()
      } catch (_) {
        /* 个别容器节点不可获焦，忽略 */
      }
    })
  },
  true
)

// 切回软件（窗口重新获焦）时，若焦点悬空（activeElement 为 body），把焦点还给
// 最后活跃的编辑器，让用户直接继续打字；已有具体焦点时绝不抢占
window.addEventListener('focus', () => {
  setTimeout(() => {
    const active = document.activeElement
    if (active && active !== document.body) return
    const t = lastEditor
    if (t && document.contains(t)) {
      try {
        t.focus()
      } catch (_) {
        /* noop */
      }
    }
  }, 100)
})

// ---------- 系统级失焦兜底（永久保留的安全网） ----------
// 系统对话框 / Alt+Tab / 第三方弹窗等遗留的 WebContents 键盘焦点丢失：鼠标正常、键盘无响应。
// mousedown 捕获阶段检测 document.hasFocus()=false 时请求主进程归还键盘焦点，
// 点击任意界面元素即自动恢复打字，无需重启软件
window.addEventListener(
  'mousedown',
  () => {
    if (!document.hasFocus()) window.electronAPI?.requestFocus?.()
  },
  true
)

// 全局错误出口：写主进程日志（userData/logs/app.log）+ 界面 Toast 提示。
// 只在这里注册 window error / unhandledrejection 监听，避免与组件内重复记录同一错误
// 错误提示统一用友好文案 + 操作按钮，避免原生报错吓到用户；完整报错进详情与剪贴板
const FRIENDLY_ERROR_TITLE = '哎呀，页面出了一点小差错，请点击刷新。'

// 组装给用户复制的诊断文本：时间 + 阶段 + 报错信息 + 堆栈，便于邮件反馈定位
function diagnosticText(err, info) {
  const msg = err?.message || String(err || '未知错误')
  const stack = err?.stack || ''
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  return `时间: ${new Date().toLocaleString()}\n来源: ${info}\n信息: ${msg}\n${stack ? '堆栈:\n' + stack + '\n' : ''}环境: ${ua}`
}

// 一键复制：优先 navigator.clipboard，失败回退隐藏 textarea + execCommand（Electron file:// 下更稳）
function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => copyTextFallback(text)
    )
  }
  return Promise.resolve(copyTextFallback(text))
}
function copyTextFallback(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch (_) {
    ok = false
  }
  ta.remove()
  return ok
}

function reportGlobalError(err, info) {
  const msg = err?.message || String(err || '未知错误')
  const detail = err?.stack || ''
  console.error('[renderer]', info, err)
  window.electronAPI?.logFromRenderer?.(`${info}: ${msg}\n${detail}`)
  toast.error(FRIENDLY_ERROR_TITLE, `${info}: ${msg}\n${detail}`, [
    {
      label: '复制错误信息',
      run: (id) => {
        copyText(diagnosticText(err, info)).then((ok) =>
          ok ? toast.success('错误信息已复制到剪贴板，欢迎粘贴给我反馈') : toast.warn('复制失败，请手动截图反馈')
        )
        removeToast(id)
      }
    },
    {
      label: '刷新页面',
      run: (id) => {
        removeToast(id)
        location.reload()
      }
    }
  ])
}

window.addEventListener('error', (e) => {
  reportGlobalError(e.error || new Error(e.message || '脚本错误'), `uncaught @ ${e.filename || ''}:${e.lineno || ''}`)
})
window.addEventListener('unhandledrejection', (e) => {
  reportGlobalError(e.reason, 'unhandledrejection')
})

// 渲染进程事件循环看门狗 v2：后台豁免 + 三级分阶段提示。
// Chromium 对隐藏 / 失焦窗口的定时器有重节流（最长钳制为 1 次/分钟），挂机或切后台后
// 心跳间隔会被拉大到数十秒——这是此前「卡顿 58991 毫秒」误报的根源。因此隐藏 / 无焦点
// 时只重置心跳不测量；恢复前台后从零开始累计，只有前台真实阻塞才进入分阶段提示
let lastBeat = Date.now()
// 轻量 Toast 阶段的节流标记：同一次卡顿只提示一次
let lastStageToastAt = 0
setInterval(() => {
  const now = Date.now()
  if (document.hidden || !document.hasFocus()) {
    lastBeat = now
    return
  }
  const drift = now - lastBeat - 1000
  lastBeat = now
  if (drift > 60000) {
    // 第三级（>60s）：请主进程弹阻塞对话框（文案适配自动保存机制，引导重载 / 重启）
    const ms = Math.round(drift)
    window.electronAPI?.logFromRenderer?.(`warn: 渲染进程事件循环阻塞约 ${ms}ms（已弹窗引导重载）`)
    window.electronAPI?.freezeDetected?.(ms)
    return
  }
  if (drift > 15000) {
    // 第二级（>15s）：轻量 Toast 提示，30s 内不重复
    if (now - lastStageToastAt > 30000) {
      lastStageToastAt = now
      toast.info('数据量较大，正在处理，请稍候…')
      window.electronAPI?.logFromRenderer?.(`warn: 渲染进程事件循环阻塞约 ${Math.round(drift)}ms（Toast 提示）`)
    }
    return
  }
  if (drift > 5000) {
    // 第一级（>5s）：右下角状态指示器轻提示（pointer-events:none，绝不拦截操作）
    setSaveStatus('busy', 10000)
    window.electronAPI?.logFromRenderer?.(`warn: 渲染进程事件循环阻塞约 ${Math.round(drift)}ms（状态栏提示）`)
  }
}, 1000)

const app = createApp(App)
// Vue 内部错误（渲染函数 / 生命周期钩子 / 事件处理器）默认只 console 警告：
// 全局接管后记录组件名与错误阶段，写日志并弹 Toast，用户可见而非界面悄然异常
app.config.errorHandler = (err, instance, info) => {
  const name = instance?.$?.type?.__name || instance?.$?.type?.name || '匿名组件'
  reportGlobalError(err, `vue @ ${name} / ${info}`)
}
app.mount('#app')
