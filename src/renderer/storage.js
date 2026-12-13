const KEY = 'writing-studio-data'

const hasElectron = () => typeof window !== 'undefined' && !!window.electronAPI

export const storage = {
  async load() {
    if (hasElectron()) {
      const data = await window.electronAPI.loadData()
      return data || null
    }
    try {
      const raw = localStorage.getItem(KEY)
      return raw ? JSON.parse(raw) : null
    } catch (err) {
      console.error('[storage] read failed:', err)
      throw err
    }
  },
  async save(data) {
    if (hasElectron()) {
      // 预序列化为字符串再走 IPC：渲染进程一次 stringify，主进程免掉全量 JSON.stringify，
      // 结构化克隆只搬一个字符串（近 memcpy），百万字大文档下显著降低两侧卡顿
      await window.electronAPI.saveData(JSON.stringify(data, null, 2))
      return
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(data, null, 2))
    } catch (err) {
      console.error('[storage] write failed:', err)
    }
  },
  // 同步保存：仅用于关窗前（beforeunload），确保数据落盘后窗口才销毁
  saveSync(data) {
    if (hasElectron() && window.electronAPI.saveDataSync) {
      window.electronAPI.saveDataSync(JSON.stringify(data, null, 2))
      return
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(data))
    } catch (err) {
      console.error('[storage] sync write failed:', err)
    }
  }
}
