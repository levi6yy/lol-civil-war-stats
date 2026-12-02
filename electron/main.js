const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage } = require('electron')
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')

const isDev =
  process.env.NODE_ENV === 'development'
    ? true
    : process.env.NODE_ENV === 'production'
      ? false
      : !app.isPackaged
const ROOT = path.join(__dirname, '..')
// 支持通过环境变量指定数据目录（便携模式 / 自动化测试用）
const DATA_DIR =
  process.env.CIVILWAR_DATA_DIR || (isDev ? path.join(ROOT, 'data') : path.join(app.getPath('userData'), 'data'))
const SHOT_DIR = path.join(DATA_DIR, 'screenshots')

const db = require('./db')
const backup = require('./backup')
const { parseScreenshot, mergeParsed, collectMissingCells, applyCellResults } = require('./parser')
const { parseText } = require('./text-parser')

let win = null

function ensureDirs() {
  for (const d of [DATA_DIR, SHOT_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true })
  }
}

function pythonPath() {
  const res = process.resourcesPath || ROOT
  const candidates = [
    process.env.CIVILWAR_PYTHON,
    path.join(ROOT, '.venv', 'Scripts', 'python.exe'),
    path.join(res, 'venv', 'Scripts', 'python.exe'),
    path.join(res, 'python', 'python.exe'),
    path.join(ROOT, 'python', 'python.exe')
  ].filter(Boolean)
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return 'python'
}

function ocrScriptPath() {
  const res = process.resourcesPath || ROOT
  const candidates = [path.join(res, 'ocr', 'ocr_main.py'), path.join(ROOT, 'ocr', 'ocr_main.py')]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return candidates[1]
}

// 英雄头像库：打包后在 resources\avatars，开发时直接用项目根目录的「英雄头像」
function avatarLibDir() {
  const res = process.resourcesPath || ROOT
  const candidates = [path.join(res, 'avatars'), path.join(ROOT, '英雄头像')]
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.readdirSync(c).some((f) => /\.png$/i.test(f))) return c
    } catch (e) {
      /* ignore */
    }
  }
  return null
}

function avatarScriptPath() {
  const res = process.resourcesPath || ROOT
  const candidates = [path.join(res, 'ocr', 'avatar_match.py'), path.join(ROOT, 'ocr', 'avatar_match.py')]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return candidates[1]
}

function runPy(script, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const py = pythonPath()
    // 打包后 ROOT 位于 app.asar 内部，不能作为进程工作目录，改用 resources 目录
    const cwd = app.isPackaged ? process.resourcesPath : ROOT
    const child = spawn(py, [script, ...args], {
      cwd,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('识别超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒）'))
    }, timeoutMs)
    child.stdout.on('data', (d) => (out += d.toString('utf8')))
    child.stderr.on('data', (d) => (err += d.toString('utf8')))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(`无法启动 Python 子进程：${e.message}\n请确认已安装 Python 并执行过 OCR 环境安装`))
    })
    child.on('close', () => {
      clearTimeout(timer)
      const text = out.trim()
      const start = text.indexOf('{')
      if (start < 0) {
        reject(new Error('Python 子进程没有返回结果：\n' + (err || out).slice(-800)))
        return
      }
      try {
        const json = JSON.parse(text.slice(start))
        if (!json.ok) {
          reject(new Error(json.error || '识别失败'))
          return
        }
        resolve(json)
      } catch (e) {
        reject(new Error('结果解析失败：' + e.message + '\n' + text.slice(0, 300)))
      }
    })
  })
}

function runPython(args, timeoutMs = 180000) {
  return runPy(ocrScriptPath(), args, timeoutMs)
}

// 从 OCR 结果里找出「选手名」行，给头像匹配用：行中心 y + 头像边长
function avatarRowsFromOcr(ocrRes) {
  if (!ocrRes || !Array.isArray(ocrRes.blocks)) return []
  const w = ocrRes.width || 0
  const names = ocrRes.blocks
    .filter((b) => /[#＃]/.test(b.text || '') && b.x < w * 0.55)
    .sort((a, b) => a.y - b.y)
  if (names.length < 2) return []
  const diffs = []
  for (let i = 1; i < names.length; i++) diffs.push(names[i].y - names[i - 1].y)
  diffs.sort((a, b) => a - b)
  const pitch = diffs[Math.floor(diffs.length / 2)] || w * 0.062
  const side = Math.round(pitch * 0.78)
  return names.map((b) => ({ name: b.text, y: Math.round(b.y), side }))
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0f1420',
    title: '英雄联盟内战战绩统计系统',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.setMenuBarVisibility(false)
  if (isDev) {
    win.loadURL('http://127.0.0.1:5173')
  } else {
    win.loadFile(path.join(ROOT, 'dist', 'index.html'))
  }
  win.on('closed', () => (win = null))
}

// ---------------- IPC ----------------
function registerIpc() {
  ipcMain.handle('app:info', () => ({
    dataDir: DATA_DIR,
    python: pythonPath(),
    version: app.getVersion(),
    dev: isDev
  }))

  ipcMain.handle('app:open-data-dir', async () => {
    await shell.openPath(DATA_DIR)
    return { ok: true }
  })

  ipcMain.handle('ocr:recognize', async (e, paths) => {
    if (!Array.isArray(paths) || !paths.length) throw new Error('没有图片路径')
    const res = await runPython(paths)
    return res
  })

  ipcMain.handle('parse:match', async (e, payload) => {
    const base = payload.base ? parseScreenshot(payload.base) : null
    const adv = payload.advanced ? parseScreenshot(payload.advanced) : null

    // 漏识别单元格补识别（仅对主识别没拿到数值的格子做局部 OCR）
    try {
      const targets = []
      if (base && payload.basePath) {
        targets.push(...collectMissingCells(base, payload.basePath, payload.base.width))
      }
      if (adv && payload.advancedPath) {
        targets.push(...collectMissingCells(adv, payload.advancedPath, payload.advanced.width))
      }
      if (targets.length) {
        const rectFile = path.join(DATA_DIR, `.rects-${Date.now()}.json`)
        fs.writeFileSync(rectFile, JSON.stringify(targets), 'utf8')
        const out = await runPython(['--rects', rectFile], 120000)
        fs.unlinkSync(rectFile)
        const cells = out.cells || []
        const fillBase = cells.filter((c) => String(c.id).startsWith('red:') || String(c.id).startsWith('blue:'))
        applyCellResults(base, fillBase)
        applyCellResults(adv, fillBase)
      }
    } catch (err) {
      console.warn('补识别跳过:', err.message)
    }

    const merged = mergeParsed(base, adv)
    merged.baseRaw = base
    merged.advancedRaw = adv
    return merged
  })

  // 英雄头像识别：用结算截图左侧的方形头像匹配本地头像库，自动填英雄
  ipcMain.handle('avatar:match', async (e, payload) => {
    const libDir = avatarLibDir()
    if (!libDir) throw new Error('没有找到英雄头像库（项目根目录的「英雄头像」文件夹）')
    const images = []
    for (const img of (payload && payload.images) || []) {
      if (!img || !img.path) continue
      const rows = avatarRowsFromOcr(img.ocr)
      if (!rows.length) continue
      images.push({ path: img.path, rows })
    }
    if (!images.length) return { ok: true, images: [], note: '截图中没有找到选手名行' }

    const reqFile = path.join(DATA_DIR, `.avatar-req-${Date.now()}.json`)
    fs.writeFileSync(reqFile, JSON.stringify({ images }), 'utf8')
    try {
      const out = await runPy(avatarScriptPath(), ['--lib', libDir, '--input', reqFile], 120000)
      out.libDir = libDir
      out.count = images.length
      return out
    } finally {
      try {
        fs.unlinkSync(reqFile)
      } catch (err) {
        /* ignore */
      }
    }
  })

  ipcMain.handle('text:parse', async (e, payload) => {
    const text = payload && payload.text
    if (!text || !String(text).trim()) return { ok: false, error: '请先粘贴文字内容', players: [], warnings: [] }
    const champions = db.listChampions()
    return parseText(String(text), champions)
  })

  ipcMain.handle('dialog:pick-images', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '选择结算截图',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }],
      properties: ['openFile', 'multiSelections']
    })
    if (r.canceled) return []
    return r.filePaths
  })

  ipcMain.handle('clipboard:read-image', async () => {
    const img = clipboard.readImage()
    if (!img || img.isEmpty()) throw new Error('剪贴板里没有图片')
    const dir = path.join(DATA_DIR, 'clipboard')
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    const p = path.join(dir, `clip-${Date.now()}.png`)
    fs.writeFileSync(p, img.toPNG())
    return { path: p, width: img.getSize().width, height: img.getSize().height }
  })

  ipcMain.handle('files:import', async (e, paths) => {
    const out = []
    for (const src of paths || []) {
      const ext = path.extname(src) || '.png'
      const name = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`
      const dest = path.join(SHOT_DIR, name)
      fs.copyFileSync(src, dest)
      out.push(dest)
    }
    return out
  })

  ipcMain.handle('files:data-url', async (e, p) => {
    if (!p || !fs.existsSync(p)) return null
    const ext = path.extname(p).toLowerCase().replace('.', '') || 'png'
    const mime = ext === 'jpg' ? 'jpeg' : ext
    const b64 = fs.readFileSync(p).toString('base64')
    return `data:image/${mime};base64,${b64}`
  })

  ipcMain.handle('files:reveal', async (e, p) => {
    if (p && fs.existsSync(p)) shell.showItemInFolder(p)
    return { ok: true }
  })

  // 数据库统一入口
  const allow = new Set([
    'listChampions',
    'addChampion',
    'updateChampion',
    'deleteChampion',
    'saveMatch',
    'updateMatch',
    'saveMatchEdit',
    'listMatches',
    'getMatch',
    'deleteMatch',
    'ranking',
    'playerDetail',
    'overview',
    'listPlayers',
    'listAccounts',
    'listPersons',
    'createPerson',
    'renamePerson',
    'deletePerson',
    'bindAccounts',
    'unbindAccounts',
    'championSuggestions',
    'listSeasons',
    'addSeason',
    'deleteSeason',
    'updateMatchSeason',
    'getSettings',
    'saveSettings',
    'recalcAll',
    'recalibrate',
    'setScoringModel',
    'scoringInfo',
    'previewMetrics',
    'exportDetails',
    'dataAudit',
    'dbStats'
  ])
  ipcMain.handle('db:call', async (e, { action, payload }) => {
    if (!allow.has(action)) throw new Error('未知的数据库操作: ' + action)
    return db[action](payload)
  })

  ipcMain.handle('export:csv', async (e, { filename, headers, rows }) => {
    const r = await dialog.showSaveDialog(win, {
      title: '导出 CSV',
      defaultPath: path.join(app.getPath('documents'), filename || 'export.csv'),
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }]
    })
    if (r.canceled || !r.filePath) return { ok: false }
    const esc = (v) => {
      if (v == null) return ''
      const s = String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [headers.map(esc).join(',')]
    for (const row of rows) lines.push(row.map(esc).join(','))
    fs.writeFileSync(r.filePath, '\ufeff' + lines.join('\r\n'), 'utf8')
    return { ok: true, path: r.filePath }
  })

  ipcMain.handle('data:backup', async () => {
    const r = await dialog.showSaveDialog(win, {
      title: '完整备份数据',
      defaultPath: path.join(app.getPath('documents'), `内战助手完整备份-${backup.stamp()}.tar.gz`),
      filters: [{ name: '完整备份', extensions: ['tar.gz', 'tgz'] }]
    })
    if (r.canceled || !r.filePath) return { ok: false }
    await backup.createDesktopBackup({ dataDir: DATA_DIR, shotDir: SHOT_DIR, db, outFile: r.filePath })
    return { ok: true, path: r.filePath }
  })

  ipcMain.handle('data:restore', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '恢复数据（会覆盖当前数据）',
      filters: [{ name: '完整备份或旧数据库', extensions: ['tar.gz', 'tgz', 'db'] }],
      properties: ['openFile']
    })
    if (r.canceled || !r.filePaths.length) return { ok: false }
    const file = r.filePaths[0]
    const buf = fs.readFileSync(file)
    // 兼容旧的单库 .db 备份
    if (buf.length >= 100 && buf.slice(0, 15).toString('latin1') === 'SQLite format 3') {
      const auto = path.join(DATA_DIR, `civilwar-before-restore-${Date.now()}.db`)
      if (fs.existsSync(path.join(DATA_DIR, 'civilwar.db'))) {
        fs.copyFileSync(path.join(DATA_DIR, 'civilwar.db'), auto)
      }
      db.replaceDbFromBuffer(buf)
      return { ok: true, legacy: true, autoBackup: auto }
    }
    const result = await backup.restoreDesktopBackup({ archiveFile: file, dataDir: DATA_DIR, shotDir: SHOT_DIR, db })
    return { ...result, legacy: false }
  })
}

app.whenReady().then(async () => {
  ensureDirs()
  await db.init(DATA_DIR)
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  db.closeDb()
  if (process.platform !== 'darwin') app.quit()
})

process.on('uncaughtException', (err) => {
  console.error('主进程异常:', err)
})
