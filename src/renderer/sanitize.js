import DOMPurify from 'dompurify'

// 富文本 HTML 渲染前的统一消毒入口：剥离 script / 事件属性 / javascript: 协议，
// 保留 RichEditor 产出的基础排版标签（p、b、i、u、br、标题等）。
// 用于所有把内容当作 HTML 展示的只读场景，阻断备份导入、粘贴等外部来源的 XSS。
export function sanitizeHtml(html) {
  if (!html || typeof html !== 'string') return ''
  return DOMPurify.sanitize(html)
}
