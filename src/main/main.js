const { app, BrowserWindow, ipcMain, dialog, Menu, shell, clipboard, powerMonitor } = require('electron')
const path = require('path')
const fs = require('fs')

// 开发调试开关：dev 模式（VITE_DEV_SERVER_URL，npm run electron:dev）或打包版带 --debug
// 参数启动（写作台.exe --debug）时开启 DevTools（webPreferences + 菜单项）；
// 正式发布默认关闭，防止终端用户误入开发者工具
const DEBUG_MODE = !!process.env.VITE_DEV_SERVER_URL || process.argv.includes('--dev-tools')

// ---------- 数据目录与迁移 ----------
// 数据目录名固定值，与 productName 解耦：产品改名 / 升级后 userData 路径保持稳定
const USER_DATA_DIR = 'writing-studio'
// 历史数据目录名列表：未来数据目录需要改名时，把旧目录名追加到此列表，
// 升级后首次启动会自动把旧目录中的数据文件迁移到新目录（仅当新目录尚无数据时执行）
const LEGACY_DATA_DIRS = []

function pinUserData() {
  const base = app.getPath('appData')
  const target = path.join(base, USER_DATA_DIR)
  const dataName = 'writing-studio-data.json'
  if (LEGACY_DATA_DIRS.length && !fs.existsSync(path.join(target, dataName))) {
    for (const legacy of LEGACY_DATA_DIRS) {
      const legacyFile = path.join(base, legacy, dataName)
      if (fs.existsSync(legacyFile)) {
        try {
          fs.mkdirSync(target, { recursive: true })
          fs.copyFileSync(legacyFile, path.join(target, dataName))
          console.log('[main] migrated data from legacy dir:', legacy)
        } catch (err) {
          console.error('[main] legacy data migration failed:', err.message)
        }
        break
      }
    }
  }
  app.setPath('userData', target)
}
pinUserData()

const dataFile = () => path.join(app.getPath('userData'), 'writing-studio-data.json')

// ---------- 本地错误日志：写入 userData/logs/app.log，不上传任何数据 ----------
const logDir = () => path.join(app.getPath('userData'), 'logs')
function logLine(level, msg) {
  try {
    fs.mkdirSync(logDir(), { recursive: true })
    const d = new Date()
    const p = (n) => String(n).padStart(2, '0')
    const ts = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    fs.appendFileSync(path.join(logDir(), 'app.log'), `[${ts}] [${level}] ${msg}\n`, 'utf8')
  } catch (_) {
    /* 日志写入失败不再级联报错 */
  }
}
function logError(context, err) {
  console.error('[main]', context, err?.message || err)
  logLine('error', `${context}: ${err?.stack || err?.message || err}`)
}

// ---------- 自动更新（可选）：配置 WRITING_STUDIO_UPDATE_URL 环境变量后启用 ----------
// 未安装 electron-updater 或未配置更新源时静默跳过，不影响本地使用
let autoUpdater = null
try {
  autoUpdater = require('electron-updater').autoUpdater
} catch (_) {
  /* 未安装 electron-updater，跳过自动更新 */
}
function setupAutoUpdate() {
  const url = process.env.WRITING_STUDIO_UPDATE_URL
  if (!autoUpdater || !url) return
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url })
    autoUpdater.autoDownload = false
    autoUpdater.on('update-available', (info) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      dialog
        .showMessageBox(win, {
          type: 'info',
          title: '发现新版本',
          message: `发现新版本 ${info.version}，是否下载？`,
          buttons: ['下载', '稍后再说']
        })
        .then(({ response }) => {
          if (response === 0) autoUpdater.downloadUpdate()
        })
    })
    autoUpdater.on('update-downloaded', () => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      dialog
        .showMessageBox(win, {
          type: 'info',
          title: '更新就绪',
          message: '更新已下载，重启应用以完成安装。',
          buttons: ['立即重启', '稍后']
        })
        .then(({ response }) => {
          if (response === 0) autoUpdater.quitAndInstall()
        })
    })
    autoUpdater.on('error', (err) => logError('auto-update', err))
    app.whenReady().then(() => {
      autoUpdater.checkForUpdates().catch((err) => logError('check update failed', err))
    })
  } catch (err) {
    logError('auto-update setup failed', err)
  }
}
setupAutoUpdate()

// ---------- 路径安全：文件名清洗 + 越界校验，防止路径穿越 ----------
// 清洗单个文件名：替换路径分隔符与 Windows 非法字符，去首部连续点号，阻断 ../ 与绝对路径注入
const UNSAFE_NAME_RE = /[\\/:*?"<>|\u0000-\u001f]/g
function safeName(name, fallback = 'file') {
  const cleaned = String(name ?? '').replace(UNSAFE_NAME_RE, '_').replace(/^\.+/, '_').trim()
  return cleaned || fallback
}
// 拼接路径并校验解析后的绝对路径仍在基准目录内，越界即抛错
function safeJoin(baseDir, ...segments) {
  const base = path.resolve(baseDir) // nosemgrep: path-join-resolve-traversal
  const target = path.resolve(base, ...segments) // nosemgrep: path-join-resolve-traversal
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`路径越出目标目录: ${target}`)
  }
  return target
}

// ---------- 原子写入：先写临时文件再 rename 替换，写盘中途崩溃 / 断电不会损坏目标文件 ----------
function writeFileAtomic(file, data) {
  const dir = path.dirname(file)
  const tmpName = `.${safeName(path.basename(file), 'data')}.${process.pid}.${Date.now()}.tmp`
  const tmp = path.join(dir, tmpName) // nosemgrep: path-join-resolve-traversal
  fs.writeFileSync(tmp, data) // nosemgrep: detect-non-literal-fs-filename
  try {
    fs.renameSync(tmp, file) // nosemgrep: detect-non-literal-fs-filename
  } catch (err) {
    try {
      fs.unlinkSync(tmp) // nosemgrep: detect-non-literal-fs-filename
    } catch (_) {}
    throw err
  }
}

// 异步原子写入：fs.promises 走线程池，写盘 / 杀软扫描不再阻塞主进程事件循环。
// 仅 beforeunload 的同步保存（data:save-sync）保留同步版本——那是一次性且必须阻塞的。
// 路径安全性同同步版：file 仅来自 dataFile() 等主进程常量路径，tmp 经 safeName 清洗，
// 无用户可控路径参与，故与 writeFileAtomic 一样按已核实事由抑制同一条规则
async function writeFileAtomicAsync(file, data) {
  const dir = path.dirname(file)
  const tmpName = `.${safeName(path.basename(file), 'data')}.${process.pid}.${Date.now()}.tmp`
  const tmp = path.join(dir, tmpName) // nosemgrep: path-join-resolve-traversal
  await fs.promises.writeFile(tmp, data) // nosemgrep: detect-non-literal-fs-filename
  try {
    await fs.promises.rename(tmp, file) // nosemgrep: detect-non-literal-fs-filename
  } catch (err) {
    try {
      await fs.promises.unlink(tmp) // nosemgrep: detect-non-literal-fs-filename
    } catch (_) {}
    throw err
  }
}

// 保存负载兼容字符串与对象：渲染进程预序列化传字符串时主进程直接落盘，
// 免掉主进程全量 JSON.stringify；旧格式（对象）仍可保存
const toSaveText = (data) => (typeof data === 'string' ? data : JSON.stringify(data, null, 2))

// ---------- 自动快照：每日启动一份 + 保存期间每 10 分钟一份，轮转保留最近 20 份 ----------
const snapshotDir = () => path.join(app.getPath('userData'), 'auto-snapshots')
const SNAPSHOT_KEEP = 20
const SNAPSHOT_INTERVAL = 10 * 60 * 1000
let lastSnapshotAt = 0
function stampOf(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
function snapshotDataFile(reason) {
  try {
    const src = dataFile()
    if (!fs.existsSync(src)) return
    const dir = snapshotDir()
    fs.mkdirSync(dir, { recursive: true })
    const d = new Date()
    if (reason === 'launch') {
      // 启动快照每日一份：当天已有则跳过
      const dayPrefix = `auto-launch-${stampOf(d).slice(0, 8)}-`
      if (fs.readdirSync(dir).some((f) => f.startsWith(dayPrefix))) return
    }
    const target = path.join(dir, safeName(`auto-${reason}-${stampOf(d)}.json`)) // nosemgrep: path-join-resolve-traversal
    fs.copyFileSync(src, target) // nosemgrep: detect-non-literal-fs-filename
    lastSnapshotAt = Date.now()
    // 轮转：按文件名（时间戳）排序，删除最旧的超出部分
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    while (files.length > SNAPSHOT_KEEP) {
      try {
        fs.unlinkSync(path.join(dir, files.shift()))
      } catch (_) {}
    }
  } catch (err) {
    logError('snapshot failed', err)
  }
}

ipcMain.handle('data:load', () => {
  try {
    return JSON.parse(fs.readFileSync(dataFile(), 'utf8'))
  } catch (err) {
    console.error('[main] load data failed:', err.message)
    return null
  }
})

ipcMain.handle('data:save', async (_event, data) => {
  try {
    const file = dataFile()
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    await writeFileAtomicAsync(file, toSaveText(data))
    // 保存期间按最小间隔滚动快照，崩溃 / 误操作时可回退
    if (Date.now() - lastSnapshotAt > SNAPSHOT_INTERVAL) snapshotDataFile('periodic')
    return true
  } catch (err) {
    logError('save data failed', err)
    return false
  }
})

// 关窗前同步保存：渲染进程 beforeunload 阶段调用，写完才返回，防止退出丢字
ipcMain.on('data:save-sync', (event, data) => {
  try {
    const file = dataFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writeFileAtomic(file, toSaveText(data))
    event.returnValue = true
  } catch (err) {
    logError('sync save failed', err)
    event.returnValue = false
  }
})

// 渲染进程错误收集：写入本地日志便于排障
ipcMain.on('renderer:log', (_event, msg) => logLine('renderer', String(msg || '')))

// 键盘焦点兜底：系统级失焦（原生系统对话框 / Alt+Tab / 第三方弹窗遗留）后，
// WebContents 拿不回键盘焦点——鼠标事件正常但输入框无光标。渲染层在 mousedown
// 捕获阶段检测到 document.hasFocus()=false 时请求归还，主进程把焦点还给对应 WebContents
ipcMain.on('renderer:request-focus', (event) => {
  try {
    if (!event.sender.isDestroyed()) event.sender.focus()
  } catch (_) {
    /* 窗口销毁竞态，忽略 */
  }
})

// ---------- 稳定性监控：进程异常 / 窗口卡死事件写入本地日志 ----------
// 诊断「输入无光标、重启才能恢复」类问题：卡死发生在渲染层（unresponsive）还是主进程（看门狗）
function setupStabilityMonitoring() {
  // 主进程事件循环看门狗：每 500ms 应唤醒一次，实测间隔超出 2s 即判定主进程被同步任务阻塞
  // （典型原因：大 JSON 同步写盘 + 杀软扫描）；滞后值写入日志，量化卡死程度
  const LOOP_TICK_MS = 500
  const LOOP_LAG_WARN_MS = 2000
  let lastTick = Date.now()
  // 后台豁免：窗口最小化 / 失焦 / 系统锁屏时操作系统会钳制定时器与调度，
  // 心跳间隔必然拉大，此时不测量漂移，避免把正常后台节流误判为卡死
  let screenLocked = false
  try {
    powerMonitor.on('lock-screen', () => {
      screenLocked = true
    })
    powerMonitor.on('unlock-screen', () => {
      screenLocked = false
      lastTick = Date.now()
    })
  } catch (_) {
    /* 个别平台不支持 powerMonitor 时忽略锁屏豁免 */
  }
  setInterval(() => {
    const now = Date.now()
    const win = BrowserWindow.getAllWindows()[0]
    const backgrounded = screenLocked || !win || win.isMinimized() || !win.isFocused()
    if (backgrounded) {
      lastTick = now
      return
    }
    const lag = now - lastTick - LOOP_TICK_MS
    lastTick = now
    if (lag > LOOP_LAG_WARN_MS) {
      logLine('warn', `主进程事件循环阻塞约 ${Math.round(lag)}ms（疑似同步写盘 / 杀软扫描 / 大量同步 IPC）`)
    }
  }, LOOP_TICK_MS).unref?.()

  // 主进程未捕获异常 / 未处理拒绝：落日志，尽量不让主进程无声崩溃
  process.on('uncaughtException', (err) => logError('main uncaughtException', err))
  process.on('unhandledRejection', (reason) => logError('main unhandledRejection', reason))

  // 任意子进程异常退出（GPU / 渲染 / 工具进程），兜底记录比 webContents 级更广的崩溃
  app.on('child-process-gone', (_event, details) => {
    logLine('error', `子进程退出: type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`)
  })

  // 渲染层看门狗上报的超长阻塞（>60s，分阶段提示的最后一级）：写日志并弹原生对话框引导
  ipcMain.on('renderer:freeze-detected', (event, ms) => {
    const blocked = Math.max(0, Math.min(Number(ms) || 0, 3600000))
    logLine('warn', `渲染层看门狗：事件循环阻塞约 ${blocked}ms（已弹窗引导）`)
    showFreezeDialog(BrowserWindow.fromWebContents(event.sender), blocked)
  })
}

// ---------- 退出兜底：before-quit 时请渲染进程把内存数据同步落盘，写完才真正退出 ----------
let quitFlushDone = false
ipcMain.on('app:flush-done', () => {
  quitFlushDone = true
  logLine('info', '退出前同步保存完成')
  app.quit()
})
app.on('before-quit', (event) => {
  if (quitFlushDone) return
  // 拦截首次退出请求：请渲染进程同步保存（sendSync 写盘完成后回复 app:flush-done）
  event.preventDefault()
  const win = BrowserWindow.getAllWindows()[0]
  logLine('info', '退出前请求渲染进程同步保存')
  if (!win || win.isDestroyed()) {
    app.exit(0)
    return
  }
  win.webContents.send('app:save-before-quit')
  // 渲染进程卡死等异常时 3s 后强退：宁可极小概率丢最后几秒内容，也不让软件无法退出
  setTimeout(() => {
    if (!quitFlushDone) {
      logLine('warn', '退出前同步保存超时（3s），强制退出')
      app.exit(0)
    }
  }, 3000)
})

// 卡死引导弹窗：仅由渲染层看门狗 >60s 阻塞上报触发（unresponsive 只写日志不弹窗，
// 避免 5s 级短卡顿就打断用户）；一次卡死期间只弹一次，选择后 30s 冷却复位
const freezeNotified = new WeakSet()
function showFreezeDialog(win, blockedMs) {
  if (!win || win.isDestroyed() || freezeNotified.has(win)) return
  freezeNotified.add(win)
  dialog
    .showMessageBox(win, {
      type: 'warning',
      title: '界面长时间无响应',
      message: '界面长时间无响应。',
      detail:
        (blockedMs ? `检测到界面卡顿约 ${blockedMs} 毫秒。` : '') +
        '您的数据已由系统自动保护（自动保存 + 自动快照，最长每 5 秒落盘一次），' +
        '点击【重新加载界面】即可恢复；若反复出现，请通过「文件 → 保存」备份数据后重启软件，' +
        '并通过「帮助 → 意见反馈渠道」把问题告诉我。',
      buttons: ['重新加载界面', '稍后再说'],
      noLink: true
    })
    .then(({ response }) => {
      if (response === 0 && !win.isDestroyed()) win.webContents.reload()
    })
    .finally(() => {
      setTimeout(() => freezeNotified.delete(win), 30000)
    })
}

// 窗口级监控：随 createWindow 注册到每个窗口的 webContents
function attachWindowMonitor(win) {
  // Electron 判定渲染进程约 5 秒未响应输入时触发：只记录日志进入分阶段观察，
  // 弹窗交由渲染层看门狗按 60s 阈值决定，避免短卡顿频繁打断用户
  win.webContents.on('unresponsive', () => {
    logLine('error', `窗口失去响应（约 5s 级）：进入分阶段观察，url=${win.webContents.getURL()}`)
  })
  win.webContents.on('responsive', () => {
    logLine('info', '窗口恢复响应')
    freezeNotified.delete(win)
  })
  // 渲染进程崩溃（OOM / 致命异常）：记录原因，1s 后自动重载当前窗口，用户无需手动重启
  win.webContents.on('render-process-gone', (_event, details) => {
    logLine('error', `渲染进程退出: reason=${details.reason} exitCode=${details.exitCode}`)
    if (details.reason !== 'clean-exit') {
      setTimeout(() => {
        if (!win.isDestroyed()) win.webContents.reload()
      }, 1000)
    }
  })
}

setupStabilityMonitoring()

ipcMain.handle('export:save', async (event, { name, data }) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showSaveDialog(win, {
      title: '导出文件',
      defaultPath: name
    })
    if (res.canceled || !res.filePath) return { saved: false, canceled: true }
    fs.writeFileSync(res.filePath, Buffer.from(data)) // nosemgrep: detect-non-literal-fs-filename
    return { saved: true, path: res.filePath }
  } catch (err) {
    console.error('[main] export failed:', err.message)
    return { saved: false, error: err.message }
  }
})

// 批量导出：选一次文件夹，写入多个文件（自动重名追加序号）
ipcMain.handle('export:folder', async (event, { files }) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showOpenDialog(win, {
      title: '选择导出文件夹',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { saved: false, canceled: true }
    const folder = res.filePaths[0]
    const written = []
    const used = new Set()
    for (const f of files) {
      // 渲染进程传入的文件名不可信：先清洗为纯文件名，再校验拼接结果未越出所选文件夹
      const raw = safeName(f.name, '未命名')
      const dot = raw.lastIndexOf('.')
      const base = dot > 0 ? raw.slice(0, dot) : raw
      const ext = dot > 0 ? raw.slice(dot) : ''
      let name = raw
      let n = 1
      while (used.has(name)) name = `${base}(${++n})${ext}`
      used.add(name)
      const target = safeJoin(folder, name)
      fs.writeFileSync(target, Buffer.from(f.data)) // nosemgrep: detect-non-literal-fs-filename
      written.push(target)
    }
    return { saved: true, folder, paths: written }
  } catch (err) {
    console.error('[main] export folder failed:', err.message)
    return { saved: false, error: err.message }
  }
})

// 菜单「保存」：一键备份到既定路径（用户数据目录/backups），无需选择文件夹
ipcMain.handle('backup:save-quick', async (_event, { data }) => {
  try {
    const dir = path.join(app.getPath('userData'), 'backups')
    fs.mkdirSync(dir, { recursive: true })
    const name = `xiezuotai-backup-${stampOf(new Date())}.json`
    const file = path.join(dir, name)
    writeFileAtomic(file, JSON.stringify(data, null, 2))
    return { saved: true, path: file }
  } catch (err) {
    logError('quick backup failed', err)
    return { saved: false, error: err.message }
  }
})

// 导入备份前的自动快照：渲染进程确认导入后调用，把当前数据快照存入 backups，
// 导入结果不满意时可从该快照回退
ipcMain.handle('backup:pre-import', async (_event, { data }) => {
  try {
    const dir = path.join(app.getPath('userData'), 'backups')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `pre-import-${stampOf(new Date())}.json`)
    writeFileAtomic(file, JSON.stringify(data, null, 2))
    return { saved: true, path: file }
  } catch (err) {
    logError('pre-import snapshot failed', err)
    return { saved: false, error: err.message }
  }
})

// 菜单「导入」：主进程打开文件对话框并读取备份（菜单触发的动态 input 响应不稳定）
ipcMain.handle('backup:import-dialog', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  const res = await dialog.showOpenDialog(win, {
    title: '选择备份文件',
    defaultPath: app.getPath('documents'),
    filters: [{ name: '备份文件 (*.json)', extensions: ['json'] }],
    properties: ['openFile']
  })
  if (res.canceled || !res.filePaths || !res.filePaths.length) return { canceled: true }
  const file = res.filePaths[0]
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) // nosemgrep: detect-non-literal-fs-filename
    return { canceled: false, path: file, data }
  } catch (err) {
    return { canceled: false, path: file, error: err.message || String(err) }
  }
})

// PDF 导出：隐藏窗口渲染 HTML 后 printToPDF
ipcMain.handle('export:pdf', async (event, { name, html }) => {
  let pdfWin = null
  try {
    pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    const pdf = await pdfWin.webContents.printToPDF({ printBackground: true })
    const parent = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showSaveDialog(parent, {
      title: '导出 PDF',
      defaultPath: name
    })
    if (res.canceled || !res.filePath) return { saved: false, canceled: true }
    fs.writeFileSync(res.filePath, pdf) // nosemgrep: detect-non-literal-fs-filename
    return { saved: true, path: res.filePath }
  } catch (err) {
    console.error('[main] pdf export failed:', err.message)
    return { saved: false, error: err.message }
  } finally {
    if (pdfWin) pdfWin.destroy()
  }
})

// 本地备份：用户自由选择文件夹，写入带时间戳的备份文件
ipcMain.handle('backup:save', async (event, { data }) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    const res = await dialog.showOpenDialog(win, {
      title: '选择本地备份文件夹',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { saved: false, canceled: true }
    const folder = res.filePaths[0]
    const name = `xiezuotai-backup-${stampOf(new Date())}.json`
    const file = safeJoin(folder, name)
    writeFileAtomic(file, JSON.stringify(data, null, 2))
    return { saved: true, path: file }
  } catch (err) {
    logError('backup failed', err)
    return { saved: false, error: err.message }
  }
})

// 软件使用介绍：结构化文本，由渲染层自定义弹窗展示（系统 dialog 无法加粗标题、尺寸不可控）。
// 措辞面向普通用户，与 README 使用说明保持同步；右下角状态指示器说明仅在 README 中出现
const INTRO_SECTIONS = {
  lead: '写作台是一款本地写作软件，全部数据保存在本机，无需登录。',
  sections: [
    {
      title: '一、我的文章（新建方式）',
      items: [
        '主页输入标题回车或点「新建文章」创建，点击卡片进入文章工作区。',
        '「载入示例作品」一键创建含章节、人物关系与时间轴的样例文章，帮助快速了解功能。'
      ]
    },
    {
      title: '二、我的灵感（新建方式）',
      items: [
        '主页输入标题回车或点「+ 新建灵感」创建，标题留空则默认「未命名灵感」，点击卡片展开编辑。',
        '灵感为独立富文本，记录想法、点子、片段与素材。'
      ]
    },
    {
      title: '三、人物关系',
      items: [
        '列头「+ 新建」直接创建关系图；添加人物与阵营（一人可加入多个阵营）、连线建立关系。',
        '拖放人物卡片到阵营标签入营 / 移出。',
        '「暗线」用于标记小说中尚未公开的关系（灰色虚线呈现，仅作者可见）；工具栏「显示隐藏线」可一键隐藏暗线，以普通读者视角检查信息差。',
        '选中人物弹出信息浮窗，可自由拖动、可关闭。',
        '画布可拖动平移；滚轮上滚放大、下滚缩小。'
      ]
    },
    {
      title: '四、时间轴',
      items: [
        '列头「+ 新建」直接新建文段，填写时间（可空）、事件（必填）与描述。',
        '按住文段手柄拖拽排序；文段可关联章节与人物（关联面板支持搜索）。',
        '「创建分支」可从任意文段分叉出平行时间线，与主线多列并排显示，便于推演不同剧情走向。',
        '拉宽窗口或点击窗口「最大化」后支持左右滚动，查看分支内容。',
        '删除章节、人物关系或人物后，指向它们的时间轴关联自动清除。'
      ]
    },
    {
      title: '五、章节',
      items: [
        '列头「+ 新建」添加章节，章节列每次展示一张正文卡片。',
        '侧栏「目录」汇总全部章节：点选打开对应正文卡片，按住条目拖拽可手动调整章节顺序，「↑↓」切换正序 / 逆序显示；未打开章节时点击正文区虚框，也会弹出目录供选择。',
        '侧栏统一设置字号与首行缩进，选中文字可加粗、斜体。',
        '编辑状态（光标在编辑器内）按 F11 全屏化该文本窗口，再次按 F11 或 Esc 退出。',
        '正文卡片右上角「✕」仅关闭页面（章节保留在目录中），垃圾桶按钮删除章节（有确认提示，可在回收站恢复）。',
        '列头「导出」选全部或指定文本窗口，格式 .md / .rtf / .png。'
      ]
    },
    {
      title: '六、批量删除',
      items: ['主页右栏「批量删除」点「进入批量模式」，勾选多个文章或灵感（可全选 / 清空），点「删除所选」一次性移入回收站。']
    },
    {
      title: '七、批量导出',
      items: ['主页右栏「批量导出」点「进入批量模式」，勾选多个文章或灵感，点「导出所选 (.rtf)」并选择一次文件夹，逐个导出为独立 .rtf 文件（重名自动加序号）。']
    },
    {
      title: '八、本地备份',
      items: [
        '主页右栏「本地备份」：将全部数据快照保存为 JSON 文件到自选文件夹。',
        '菜单「文件 → 保存」（Ctrl+S）：一键备份到本机数据目录的 backups 文件夹，无需选择路径。'
      ]
    },
    {
      title: '九、本地导入',
      items: [
        '主页右栏「本地导入」或菜单「文件 → 导入」：选择备份 .json 文件，确认前先预览将覆盖 / 补入的文章与灵感明细；确认后仅修正备份中的文章与灵感——同 id 以备份版本覆盖，备份独有的补入，其章节等子项目同样按 id 覆盖 / 补入；导出后新增的文章、灵感与章节保留不变。',
        '确认导入前会自动把当前数据快照保存到本机数据目录的 backups 文件夹（pre-import-*.json），导入结果不满意可从该快照恢复。'
      ]
    },
    {
      title: '十、数据统计',
      items: ['主页右栏「数据统计」：展示今日 / 年度 / 累计的码字字数与码字时长，并以月历标注每日字数。']
    },
    {
      title: '十一、回收站',
      items: [
        '删除的文章、灵感、章节（含人物关系图 / 时间轴）进入主页右栏「回收站」，保留 30 天，可随时恢复或彻底删除。',
        '恢复章节需要其所属文章仍存在；删除整篇文章后其章节随文章一起进回收站，恢复文章即全部还原。',
        '软件每日启动与保存期间会自动快照到本机数据目录的 auto-snapshots 文件夹（保留最近 20 份），异常情况可手动把快照文件重命名为 writing-studio-data.json 放回数据目录恢复。'
      ]
    }
  ],
  workspaceTop:
    '文章工作区顶部：「大纲」记录母任务内容；「导入」读取人物关系或时间轴文件（.csv / .svg，自动识别类型）；「导出」弹出导出面板，勾选「章节全部内容（合并为一个文档）」「人物关系」「时间轴」并各自选择格式（章节：.rtf / .pdf，关系与时间轴：.svg / .csv）。'
}

// Bug 解决指引：汇总本软件使用中已遇到过的典型问题与对应解法，措辞面向普通用户。
// 结构化数据，经 menu-action 通道下发，由渲染层内嵌弹窗展示（与软件介绍弹窗同一套样式）
const BUG_GUIDE = {
  lead: '常见问题与解决方法',
  sections: [
    {
      title: '1. 输入框没有光标 / 打字没反应 / 界面卡住',
      items: [
        '多为数据量较大时的短暂卡顿：先等几秒，界面恢复后可正常继续使用；',
        '仍无响应时，点击卡死引导弹窗中的「重新加载界面」，或菜单「视图 → 重新加载」，或关闭重启软件；',
        '短时间内反复出现时：先「文件 → 保存」备份数据，再重启软件，并通过「意见反馈渠道」告诉我。'
      ]
    },
    {
      title: '2. 顶部提示「自动保存失败」',
      items: ['检查磁盘剩余空间是否充足；清理空间后，通过「文件 → 保存」手动备份一次。']
    },
    {
      title: '3. 启动时提示「本地数据加载异常」',
      items: [
        '数据文件可能损坏，可用自动快照恢复：打开数据文件夹（帮助菜单），进入 auto-snapshots 子文件夹，选一份日期最近的快照，重命名为 writing-studio-data.json 放回数据文件夹，然后重启软件。'
      ]
    },
    {
      title: '4. 备份导入失败',
      items: [
        '请确认选择的是本软件「导出 / 保存备份」生成的 .json 文件；',
        '导入前软件会自动保存一次快照，导入结果不满意可随时回退。'
      ]
    },
    {
      title: '5. 时间轴 / 分支内容太宽看不全',
      items: [
        '常规窗口下时间轴支持上下滚动；点击时间轴窗口右上角「最大化」展开为大窗口，即可左右拖动滚动条查看全部内容。'
      ]
    },
    {
      title: '6. 人物关系图中的暗线（虚线）不见了',
      items: ['工具栏「显示隐藏线」未勾选时会隐藏全部暗线，重新勾选即可恢复显示。']
    },
    {
      title: '7. 章节卡片不见了 / 找不到某个章节',
      items: [
        '章节列每次只展示一张正文卡片：点击侧栏「目录」选择章节，或点击正文区的虚线提示框，在弹出的目录列表中点选即可打开。'
      ]
    },
    {
      title: '8. 其他问题',
      items: ['通过「帮助 → 意见反馈渠道」联系我：cingyoku@163.com']
    }
  ]
}

// 意见反馈渠道：展示联系邮箱并支持一键复制（复制动作在渲染层经 IPC 调主进程 clipboard）
const FEEDBACK_EMAIL = 'cingyoku@163.com'
const FEEDBACK_INFO = {
  lead: '遇到无法通过「Bug 解决指引」解决的问题，或有功能改进建议，欢迎写信给我：',
  email: FEEDBACK_EMAIL
}

// 剪贴板写入：意见反馈弹窗「复制邮箱」按钮使用（渲染层无 Node clipboard 权限，经 IPC 调主进程）
ipcMain.handle('clipboard:write-text', (_event, text) => {
  clipboard.writeText(String(text ?? ''))
  return true
})

// 菜单 / 帮助动作统一下发：payload 为结构化弹窗数据（单源维护在主进程，渲染层只负责展示）
function sendMenuAction(name, payload) {
  const win = BrowserWindow.getAllWindows()[0]
  win?.webContents.send('menu-action', name, payload)
}

function buildMenu() {
  // payload：结构化弹窗数据随通道透传给渲染层（如软件介绍弹窗内容，单源维护在主进程）
  const send = sendMenuAction
  const template = [
    {
      label: '文件(F)',
      submenu: [
        {
          label: '保存',
          accelerator: 'CmdOrCtrl+S',
          click: () => send('save-backup')
        },
        {
          label: '导入',
          click: () => send('import-backup')
        },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '编辑(E)',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' }
      ]
    },
    {
      label: '视图(V)',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { type: 'separator' },
        // 仅 dev 模式 / --debug 启动时显示开发者工具与强制刷新入口；生产版隐藏。
        // 强制刷新（reloadIgnoringCache）仅用于开发期绕过资源缓存，
        // 打包版为 file:// 本地加载，与普通刷新效果等价，无需暴露给最终用户；
        // 配合 webPreferences.devTools=false 让 F12 在最终用户环境中彻底失效
        ...(DEBUG_MODE
          ? [
              { label: '强制重新加载', role: 'forceReload' },
              { label: '开发者工具', role: 'toggleDevTools' },
              { type: 'separator' }
            ]
          : []),
        { label: '进入 / 退出全屏', role: 'togglefullscreen' }
      ]
    },
    {
      label: '窗口(W)',
      submenu: [{ label: '最小化', role: 'minimize' }, { label: '关闭窗口', role: 'close' }]
    },
    {
      label: '帮助(H)',
      submenu: [
        { label: '软件介绍', click: () => send('show-intro', INTRO_SECTIONS) },
        { label: 'Bug解决指引', click: () => send('show-bug-guide', BUG_GUIDE) },
        { label: '意见反馈渠道', click: () => send('show-feedback', FEEDBACK_INFO) },
        { type: 'separator' },
        {
          label: '打开数据文件夹',
          click: () => shell.openPath(app.getPath('userData'))
        },
        {
          label: '打开日志文件夹',
          click: () => {
            fs.mkdirSync(logDir(), { recursive: true })
            shell.openPath(logDir())
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: '写作台',
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 生产版关闭 DevTools（F12 / Ctrl+Shift+I 均失效）；dev 或 --debug 启动时保留调试能力
      devTools: DEBUG_MODE
    }
  })
  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../../dist/index.html'))
  }
  attachWindowMonitor(win)
}

app.whenReady().then(() => {
  buildMenu()
  createWindow()
  // 启动快照：每日一份（当天已有则跳过），升级 / 异常情况可回退
  snapshotDataFile('launch')
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
