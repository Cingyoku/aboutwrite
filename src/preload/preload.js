const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  // 关窗前的同步保存：异步 invoke 在窗口销毁时可能未完成，sendSync 确保落盘后才退出
  saveDataSync: (data) => ipcRenderer.sendSync('data:save-sync', data),
  exportFile: (payload) => ipcRenderer.invoke('export:save', payload),
  exportFolder: (files) => ipcRenderer.invoke('export:folder', { files }),
  saveBackup: (data) => ipcRenderer.invoke('backup:save', { data }),
  saveBackupQuick: (data) => ipcRenderer.invoke('backup:save-quick', { data }),
  // 导入备份前的自动快照：保存导入前的完整数据，导入不满意可回退
  preImportBackup: (data) => ipcRenderer.invoke('backup:pre-import', { data }),
  importBackupDialog: () => ipcRenderer.invoke('backup:import-dialog'),
  // 渲染进程错误写入本地日志
  logFromRenderer: (msg) => ipcRenderer.send('renderer:log', msg),
  // 键盘焦点兜底：渲染层检测到 WebContents 失去系统键盘焦点（系统对话框 / Alt+Tab 遗留）时请求归还
  requestFocus: () => ipcRenderer.send('renderer:request-focus'),
  // 意见反馈弹窗「复制邮箱」：经主进程写入系统剪贴板
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  // 渲染层看门狗检测到超长阻塞（>60s）时上报，主进程弹原生对话框引导重载 / 重启
  freezeDetected: (ms) => ipcRenderer.send('renderer:freeze-detected', ms),
  // 退出兜底：主进程 before-quit 拦截后请求同步落盘；渲染层写完（或无脏数据）回复 flushDone
  onFlushRequest: (cb) => ipcRenderer.on('app:save-before-quit', () => cb()),
  flushDone: () => ipcRenderer.send('app:flush-done'),
  exportPdf: (payload) => ipcRenderer.invoke('export:pdf', payload),
  onMenuAction: (cb) => ipcRenderer.on('menu-action', (_event, name, payload) => cb(name, payload))
})
