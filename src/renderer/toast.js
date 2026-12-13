import { reactive } from 'vue'

// 全局 Toast 队列：替代原生 alert 的界面内错误 / 提示条。
// 独立成模块的原因：app.config.errorHandler 在任意组件树位置触发，
// 需要一个不依赖组件层级的推送入口，由 App.vue 渲染最终 UI。
export const toasts = reactive([])
let seq = 0
const MAX_VISIBLE = 4

// 异常风暴限制：最多同时 4 条，超出挤掉最旧的，防止错误循环刷屏挡住界面
// actions：可选操作按钮数组 [{ label, run }]，如「复制错误信息」「刷新页面」
export function pushToast(type, message, detail = '', duration = 6000, actions = []) {
  const id = ++seq
  toasts.push({
    id,
    type,
    message: String(message || ''),
    detail: detail ? String(detail) : '',
    actions: Array.isArray(actions) ? actions.slice(0, 3) : []
  })
  if (toasts.length > MAX_VISIBLE) toasts.shift()
  if (duration) setTimeout(() => removeToast(id), duration)
  return id
}

export function removeToast(id) {
  const i = toasts.findIndex((t) => t.id === id)
  if (i >= 0) toasts.splice(i, 1)
}

export const toast = {
  error: (m, d, actions, duration) => pushToast('error', m, d, duration || (actions?.length ? 12000 : 6000), actions),
  warn: (m, d) => pushToast('warn', m, d),
  info: (m, d) => pushToast('info', m, d),
  success: (m, d) => pushToast('success', m, d)
}
