import { reactive } from 'vue'

// ---------- 全局自绘确认 / 提示弹窗（替代 window.confirm / window.alert） ----------
// 原生对话框在 Windows 上关闭后会吞掉 WebContents 的键盘焦点（按钮可点、输入框无光标），
// 且对话框停留期间渲染进程事件循环被冻结，被看门狗误判为长阻塞。
// 改为界面内弹窗：焦点始终留在渲染层，关闭后归还给打开弹窗前聚焦的元素
export const dialogs = reactive([])
let seq = 0

function open(type, message, { title, confirmText, cancelText, danger } = {}) {
  return new Promise((resolve) => {
    // 触发元素：弹窗关闭后归还焦点（可能是输入框 / 按钮 / 正文编辑器）
    const prev = document.activeElement
    const id = ++seq
    dialogs.push({
      id,
      type,
      message,
      title,
      confirmText: confirmText || '确定',
      cancelText: cancelText || '取消',
      danger: !!danger,
      prev,
      resolve
    })
    // 主按钮自动获焦：Enter 直接确认、Esc 走遮罩取消；等 Vue 渲染完成后执行
    setTimeout(() => document.querySelector(`[data-dialog-primary="${id}"]`)?.focus(), 0)
  })
}

// 确认框：resolve(true)=确定 / false=取消；danger=true 时确定键显示为警示色（删除类操作）
export function uiConfirm(message, opts = {}) {
  return open('confirm', message, opts)
}

// 提示框：仅「确定」，resolve(true)；多行文本按原样显示
export function uiAlert(message, opts = {}) {
  return open('alert', message, opts)
}

// 关闭并结算：先出队（Vue 微任务重渲染卸载弹窗），宏任务里归还焦点、兑现 Promise；
// 焦点归还先于 resolve，避免后续删除操作移除触发元素导致归还落空
function settle(id, result) {
  const i = dialogs.findIndex((d) => d.id === id)
  if (i < 0) return
  const d = dialogs.splice(i, 1)[0]
  setTimeout(() => {
    const el = d.prev
    if (el && el.isConnected) {
      try {
        el.focus({ preventScroll: true })
      } catch (_) {
        try {
          el.focus()
        } catch (_2) {
          /* 个别容器节点不可获焦，忽略 */
        }
      }
    }
    d.resolve(result)
  }, 0)
}

export function acceptDialog(id) {
  settle(id, true)
}

export function dismissDialog(id) {
  settle(id, false)
}
