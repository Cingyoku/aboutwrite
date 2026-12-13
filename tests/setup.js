// 测试环境桩：store.js 模块级注册 window / document 事件监听，storage.js 需要localStorage 回退
globalThis.window = { addEventListener() {} }
globalThis.document = {
  addEventListener() {},
  // store.js decodeEntities 按需创建 textarea；测试数据不含 HTML 实体，空实现即可
  createElement: () => ({
    set innerHTML(_) {},
    get value() {
      return ''
    }
  })
}
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear()
}
