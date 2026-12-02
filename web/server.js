// 内战助手 · 网页版服务端（Node >= 18）
// 启动：node web/server.js  环境变量：PORT / DATA_DIR / OCR_PYTHON / ALLOW_REGISTER / ADMIN_USER / ADMIN_PASS
const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const zlib = require('zlib')
const { spawn } = require('child_process')

const ROOT = path.join(__dirname, '..')
const WEB_DIR = __dirname
const PUBLIC_DIR = path.join(WEB_DIR, 'public')
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(WEB_DIR, 'data')
process.env.CIVILWAR_DATA_DIR = DATA_DIR

const auth = require('./auth')
const perms = require('./permissions')
const backup = require('./backup')
const db = require('../electron/db')
const { parseScreenshot, mergeParsed, collectMissingCells, applyCellResults } = require('../electron/parser')
const { parseText } = require('../electron/text-parser')

const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
const THUMB_DIR = path.join(DATA_DIR, 'thumbs')
const PORT = Number(process.env.PORT || 8080)

// ---------------- 基础工具 ----------------
function acceptsGzip(req) {
  return !!req && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
}

function sendBuffer(res, code, data, headers) {
  if (res.writableEnded) return
  res.writeHead(code, headers)
  res.end(data)
}

function json(res, code, body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8')
  // 大于 1KB 的 JSON 走 gzip；用异步压缩，避免大排行榜/详情阻塞事件循环
  const gz = raw.length > 1024 && acceptsGzip(res.req)
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': raw.length
  }
  if (!gz) return sendBuffer(res, code, raw, headers)
  zlib.gzip(raw, (err, data) => {
    if (err || !data) return sendBuffer(res, code, raw, headers)
    headers['Content-Encoding'] = 'gzip'
    headers['Vary'] = 'Accept-Encoding'
    headers['Content-Length'] = data.length
    sendBuffer(res, code, data, headers)
  })
}

function readBody(req, limit = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error(`请求体过大（上限 ${Math.round(limit / 1024 / 1024)}MB）`))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const buf = await readBody(req)
  if (!buf.length) return {}
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch (e) {
    throw new Error('请求体不是合法 JSON')
  }
}

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase()
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.bmp': 'image/bmp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.map': 'application/json; charset=utf-8'
    }[ext] || 'application/octet-stream'
  )
}

function serveFile(res, file, cache = 'no-cache') {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404')
    return
  }
  const stat = fs.statSync(file)
  const type = mimeOf(file)
  const compressible = /^(text\/|application\/(json|javascript|xml)|image\/svg)/.test(type)
  if (compressible && stat.size > 1024 && acceptsGzip(res.req)) {
    fs.readFile(file, (readErr, raw) => {
      if (readErr) {
        if (!res.writableEnded) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        return res.end('read error')
      }
      zlib.gzip(raw, (err, gz) => {
        if (err) {
          if (res.writableEnded) return
          res.writeHead(200, { 'Content-Type': type, 'Content-Length': raw.length, 'Cache-Control': cache })
          return res.end(raw)
        }
        if (res.writableEnded) return
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': gz.length,
          'Content-Encoding': 'gzip',
          'Vary': 'Accept-Encoding',
          'Cache-Control': cache
        })
        res.end(gz)
      })
    })
    return
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': cache })
  fs.createReadStream(file).pipe(res)
}

// ---------------- OCR / 头像匹配（可选依赖 python） ----------------
// 依次尝试：环境变量 OCR_PYTHON → 项目自带便携运行时 → 项目 .venv → 系统 PATH
// （计划任务以 SYSTEM 身份启动时，用户级 PATH 里的 python 不可见，所以必须用项目内的解释器）
let cachedPy = null
function pythonPath() {
  if (process.env.OCR_PYTHON) return process.env.OCR_PYTHON
  if (cachedPy) return cachedPy
  const win = process.platform === 'win32'
  const candidates = win
    ? [path.join(ROOT, 'python-runtime', 'python.exe'), path.join(ROOT, '.venv', 'Scripts', 'python.exe')]
    : [path.join(ROOT, '.venv', 'bin', 'python3'), path.join(ROOT, 'python-runtime', 'bin', 'python3')]
  for (const c of candidates) {
    if (fs.existsSync(c)) { cachedPy = c; return c }
  }
  return win ? 'python' : 'python3'
}

function runPy(script, args, timeoutMs = 180000, onSpawn = null) {
  return new Promise((resolve, reject) => {
    const p = spawn(pythonPath(), [script, ...args], {
      cwd: ROOT,
      windowsHide: true,
      // 强制子进程用 UTF-8 输出，否则 Windows 默认代码页会把中文变成乱码
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
    if (onSpawn) onSpawn(p)
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      p.kill()
      reject(new Error('识别超时，请裁剪截图后重试'))
    }, timeoutMs)
    p.stdout.on('data', (d) => (out += d.toString('utf8')))
    p.stderr.on('data', (d) => (err += d.toString('utf8')))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error('没有找到 Python，可设置 OCR_PYTHON 环境变量；截图识别为可选功能：' + e.message))
    })
    p.on('close', () => {
      clearTimeout(timer)
      const text = out.trim()
      const start = text.indexOf('{')
      if (start < 0) {
        reject(new Error('Python 子进程没有返回结果（确认已 pip install -r ocr/requirements.txt）：\n' + (err || out).slice(-800)))
        return
      }
      try {
        const json = JSON.parse(text.slice(start))
        if (!json.ok) return reject(new Error(json.error || '识别失败'))
        resolve(json)
      } catch (e) {
        reject(new Error('结果解析失败：' + e.message))
      }
    })
  })
}

// OCR 单并发队列：8G 服务器上多个 Python/ONNX 进程同时跑会抢 CPU 和内存
const OCR_TIMEOUT_MS = Number(process.env.OCR_TIMEOUT_MS || 180000)
const ocrQueue = []
let ocrRunning = null
let ocrJobSeq = 0
const ocrJobs = new Map()
function ocrStatus(requestId = '') {
  const rid = String(requestId || '')
  const mineRunning = !!(ocrRunning && rid && ocrRunning.clientId === rid)
  const queuedIndex = rid ? ocrQueue.findIndex((j) => j.clientId === rid) : -1
  let ahead = null
  if (rid) {
    if (mineRunning) ahead = 0
    else if (queuedIndex >= 0) ahead = queuedIndex + (ocrRunning ? 1 : 0)
  }
  return {
    busy: !!ocrRunning,
    queued: ocrQueue.length,
    ahead,
    mine_running: mineRunning,
    current: ocrRunning ? { id: ocrRunning.id, files: ocrRunning.files ? ocrRunning.files.length : 0, started_at: ocrRunning.startedAt } : null
  }
}
function enqueueOcr(files, { warmup = false, clientId = '' } = {}) {
  return new Promise((resolve, reject) => {
    const job = {
      id: ++ocrJobSeq,
      clientId: String(clientId || ''),
      files,
      warmup,
      resolve,
      reject,
      enqueuedAt: Date.now(),
      startedAt: null,
      cancelled: false,
      child: null
    }
    if (job.clientId) ocrJobs.set(job.clientId, job)
    ocrQueue.push(job)
    pumpOcr()
  })
}
function pumpOcr() {
  if (ocrRunning || !ocrQueue.length) return
  const job = ocrQueue.shift()
  ocrRunning = job
  job.startedAt = Date.now()
  const args = job.warmup ? ['--warmup'] : job.files
  runPy(path.join(ROOT, 'ocr', 'ocr_main.py'), args, OCR_TIMEOUT_MS, (child) => {
    job.child = child
    if (job.cancelled) child.kill()
  })
    .then((out) => job.resolve(out))
    .catch((e) => job.reject(e))
    .finally(() => {
      if (job.clientId) ocrJobs.delete(job.clientId)
      ocrRunning = null
      pumpOcr()
    })
}
function warmupOcr() {
  if (process.env.OCR_WARMUP === '0') return
  // 启动后预热一次，让 Python 依赖和 ONNX 模型文件进入系统缓存；不阻塞服务启动
  setTimeout(() => {
    enqueueOcr([], { warmup: true })
      .then(() => console.log('OCR 预热完成'))
      .catch((e) => console.warn('OCR 预热跳过：', e.message || e))
  }, 1200)
}

// 取消排队中或正在跑的 OCR：排队任务直接移出队列，运行中的任务杀掉 Python 子进程
function cancelOcr(requestId) {
  const rid = String(requestId || '')
  if (!rid) return false
  const queuedIndex = ocrQueue.findIndex((j) => j.clientId === rid)
  if (queuedIndex >= 0) {
    const [job] = ocrQueue.splice(queuedIndex, 1)
    job.cancelled = true
    job.reject(new Error('识别已取消'))
    ocrJobs.delete(rid)
    return true
  }
  if (ocrRunning && ocrRunning.clientId === rid) {
    ocrRunning.cancelled = true
    ocrRunning.reject(new Error('识别已取消'))
    if (ocrRunning.child) ocrRunning.child.kill()
    return true
  }
  return false
}

function avatarLibDir() {
  const d = path.join(ROOT, '英雄头像')
  return fs.existsSync(d) ? d : null
}

function avatarRowsFromOcr(ocrRes) {
  if (!ocrRes || !Array.isArray(ocrRes.blocks)) return []
  const w = ocrRes.width || 0
  const names = ocrRes.blocks.filter((b) => /[#＃]/.test(b.text || '') && b.x < w * 0.55).sort((a, b) => a.y - b.y)
  if (names.length < 2) return []
  const diffs = []
  for (let i = 1; i < names.length; i++) diffs.push(names[i].y - names[i - 1].y)
  diffs.sort((a, b) => a - b)
  const pitch = diffs[Math.floor(diffs.length / 2)] || w * 0.062
  const side = Math.round(pitch * 0.78)
  return names.map((b) => ({ name: b.text, y: Math.round(b.y), side }))
}

// ---------------- 上传 ----------------
const ALLOW_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])

function saveUpload(buffer, filename) {
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true })
  let ext = path.extname(String(filename || '')).toLowerCase()
  if (!ALLOW_EXT.has(ext)) ext = '.png'
  const id = crypto.randomBytes(12).toString('hex') + ext
  fs.writeFileSync(path.join(UPLOAD_DIR, id), buffer)
  return id
}

function uploadPath(id) {
  const safe = path.basename(String(id || ''))
  if (!/^[a-f0-9]{24}\.(png|jpg|jpeg|webp|bmp)$/i.test(safe)) return null
  const f = path.join(UPLOAD_DIR, safe)
  return fs.existsSync(f) ? f : null
}

function shotPath(name) {
  const safe = path.basename(String(name || ''))
  const candidates = [path.join(DATA_DIR, 'shots', safe), path.join(ROOT, 'shots', safe), path.join(UPLOAD_DIR, safe)]
  return candidates.find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) || null
}

// 登录后才允许看截图；缩略图按需生成并缓存，避免详情页反复拉原图
const thumbJobs = new Map()
function thumbPathFor(source, width) {
  const key = crypto.createHash('sha1').update(source).digest('hex').slice(0, 16)
  return path.join(THUMB_DIR, `${key}-${width}.webp`)
}
function ensureThumb(source, width) {
  const out = thumbPathFor(source, width)
  try {
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(source).mtimeMs) return Promise.resolve(out)
  } catch (e) {
    /* ignore */
  }
  const key = out
  if (thumbJobs.has(key)) return thumbJobs.get(key)
  try {
    if (!fs.existsSync(THUMB_DIR)) fs.mkdirSync(THUMB_DIR, { recursive: true })
  } catch (e) {
    return Promise.resolve(null)
  }
  const job = runPy(path.join(WEB_DIR, 'thumb.py'), [source, out, String(width)], 30000)
    .then(() => (fs.existsSync(out) ? out : null))
    .catch((e) => {
      console.warn('[thumb] 生成失败，回退原图：', e.message || e)
      return null
    })
    .finally(() => thumbJobs.delete(key))
  thumbJobs.set(key, job)
  return job
}
function requireLogin(req, res) {
  const ctx = makeRoleChecker(req)
  if (!ctx.user) {
    json(res, 401, { ok: false, error: '请先登录后查看截图' })
    return null
  }
  return ctx
}

// ---------------- 账号与权限 ----------------
function makeRoleChecker(req) {
  const user = auth.userFromRequest(req)
  const role = user ? user.role : 'guest'
  return {
    user,
    role,
    isSuper: role === 'super_admin',
    isAdmin: role === 'admin' || role === 'super_admin',
    seasons: (user && user.seasons) || [],
    allow: (action) => perms.can(user, action),
    canSeason: (season) => perms.canManageSeason(user, season)
  }
}

// 登录失败限流：同一 IP + 用户名 10 分钟内最多失败 5 次
const LOGIN_WINDOW_MS = Number(process.env.LOGIN_WINDOW_MS || 10 * 60 * 1000)
const LOGIN_MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS || 5)
const loginFails = new Map()
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return xff || req.socket.remoteAddress || 'unknown'
}
function loginKey(req, username) {
  return `${clientIp(req)}|${String(username || '').slice(0, 64).toLowerCase()}`
}
function loginBlockSeconds(req, username) {
  const key = loginKey(req, username)
  const item = loginFails.get(key)
  if (!item) return 0
  const now = Date.now()
  if (now - item.first > LOGIN_WINDOW_MS) {
    loginFails.delete(key)
    return 0
  }
  if (item.count < LOGIN_MAX_FAILS) return 0
  return Math.max(1, Math.ceil((item.first + LOGIN_WINDOW_MS - now) / 1000))
}
function recordLoginFail(req, username) {
  const key = loginKey(req, username)
  const now = Date.now()
  const item = loginFails.get(key)
  if (!item || now - item.first > LOGIN_WINDOW_MS) {
    loginFails.set(key, { first: now, count: 1 })
  } else {
    item.count += 1
  }
  if (loginFails.size > 5000) {
    for (const [k, v] of loginFails) if (now - v.first > LOGIN_WINDOW_MS) loginFails.delete(k)
  }
}
function clearLoginFails(req, username) {
  loginFails.delete(loginKey(req, username))
}

// 读多写少的重查询加短 TTL 缓存；任何写操作后立即清空
const DB_CACHE_TTL = Number(process.env.DB_CACHE_TTL || 15000)
const DB_CACHE_ACTIONS = new Set(['overview', 'ranking', 'playerDetail'])
const DB_WRITE_ACTIONS = new Set([
  'saveMatch',
  'saveMatchEdit',
  'deleteMatch',
  'updateMatchSeason',
  'addSeason',
  'createPerson',
  'renamePerson',
  'deletePerson',
  'bindAccounts',
  'unbindAccounts',
  'saveSettings',
  'setScoringModel',
  'recalibrate',
  'recalcAll',
  'addChampion',
  'updateChampion',
  'deleteChampion',
  'deleteSeason'
])
const dbCache = new Map()
function dbCacheKey(action, payload) {
  return action + ':' + JSON.stringify(payload ?? {})
}
function dbCacheGet(action, payload) {
  if (!DB_CACHE_ACTIONS.has(action)) return undefined
  const key = dbCacheKey(action, payload)
  const hit = dbCache.get(key)
  if (!hit) return undefined
  if (hit.expires < Date.now()) {
    dbCache.delete(key)
    return undefined
  }
  return hit.data
}
function dbCacheSet(action, payload, data) {
  if (!DB_CACHE_ACTIONS.has(action)) return
  dbCache.set(dbCacheKey(action, payload), { data, expires: Date.now() + DB_CACHE_TTL })
}
function invalidateDbCache() {
  dbCache.clear()
}

function matchIdOf(payload) {
  if (payload && typeof payload === 'object') return payload.matchId ?? payload.match_id
  return payload
}

// 一次写操作涉及的赛季：编辑/删除/换赛季要同时校验原赛季与目标赛季
function seasonTargetsOf(action, payload) {
  if (action === 'saveMatch') {
    const p = payload && typeof payload === 'object' ? payload : {}
    return [String(p.season || 'default').trim() || 'default']
  }
  if (action === 'saveMatchEdit') {
    const p = payload && typeof payload === 'object' ? payload : {}
    const old = db.getMatch(matchIdOf(p))
    const oldSeason = old?.match?.season || 'default'
    const next = p.match && p.match.season != null ? String(p.match.season).trim() || 'default' : oldSeason
    return [oldSeason, next]
  }
  if (action === 'deleteMatch') {
    const old = db.getMatch(matchIdOf(payload))
    return [old?.match?.season || 'default']
  }
  if (action === 'updateMatchSeason') {
    const p = payload && typeof payload === 'object' ? payload : {}
    const old = db.getMatch(matchIdOf(p))
    const next = String(p.season || 'default').trim() || 'default'
    return [old?.match?.season || 'default', next]
  }
  return []
}

async function handleAuth(req, res, url) {
  const p = url.pathname
  if (p === '/api/auth/me') {
    const user = auth.userFromRequest(req)
    return json(res, 200, {
      ok: true,
      user,
      role: user ? user.role : 'guest',
      is_super: !!(user && user.is_super),
      can_register: auth.count() === 0 || process.env.ALLOW_REGISTER === '1'
    })
  }
  if (p === '/api/auth/login') {
    const { username, password } = await readJson(req)
    const block = loginBlockSeconds(req, username)
    if (block > 0) {
      res.setHeader('Retry-After', String(block))
      return json(res, 429, { ok: false, error: `登录失败次数过多，请 ${Math.ceil(block / 60)} 分钟后再试` })
    }
    const user = auth.verify(username, password)
    if (!user) {
      recordLoginFail(req, username)
      return json(res, 401, { ok: false, error: '用户名或密码不对' })
    }
    clearLoginFails(req, username)
    res.setHeader('Set-Cookie', auth.issueCookie(user))
    return json(res, 200, { ok: true, user })
  }
  if (p === '/api/auth/register') {
    if (!(auth.count() === 0 || process.env.ALLOW_REGISTER === '1')) {
      return json(res, 403, { ok: false, error: '当前已关闭自助注册，请联系管理员开账号' })
    }
    const { username, password } = await readJson(req)
    // 第一个账号是总管理员；之后自助注册只给游客，管理员由总管理员在用户管理里创建
    const role = auth.count() === 0 ? 'super_admin' : 'guest'
    const user = auth.createUser(username, password, role)
    const full = auth.verify(username, password)
    res.setHeader('Set-Cookie', auth.issueCookie(full || user))
    return json(res, 200, { ok: true, user: full || user })
  }
  if (p === '/api/auth/logout') {
    res.setHeader('Set-Cookie', auth.clearCookie())
    return json(res, 200, { ok: true })
  }
  if (p === '/api/auth/password') {
    const ctx = makeRoleChecker(req)
    if (!ctx.user) return json(res, 401, { ok: false, error: '请先登录' })
    const { old_password, new_password } = await readJson(req)
    if (!auth.verify(ctx.user.username, old_password)) return json(res, 400, { ok: false, error: '原密码不对' })
    auth.setPassword(ctx.user.id, new_password)
    return json(res, 200, { ok: true })
  }
  return json(res, 404, { ok: false, error: '未知的接口' })
}

async function handleAdmin(req, res, url, ctx) {
  if (!ctx.user || !ctx.isSuper) return json(res, 403, { ok: false, error: '需要总管理员权限' })
  const p = url.pathname
  if (p === '/api/admin/users' && req.method === 'GET') {
    return json(res, 200, { ok: true, users: auth.list() })
  }
  if (p === '/api/admin/users' && req.method === 'POST') {
    const b = await readJson(req)
    const role = b.role === 'guest' ? 'guest' : 'admin'
    const user = auth.createUser(b.username, b.password, role, b.seasons || [])
    return json(res, 200, { ok: true, user })
  }
  if (p === '/api/admin/users/permissions') {
    const b = await readJson(req)
    const user = auth.setPermissions(b.id, { role: b.role || 'admin', seasons: b.seasons || [] })
    return json(res, 200, { ok: true, user })
  }
  if (p === '/api/admin/users/role') {
    const b = await readJson(req)
    return json(res, 200, { ok: true, user: auth.setRole(b.id, b.role) })
  }
  if (p === '/api/admin/users/password') {
    const b = await readJson(req)
    return json(res, 200, { ok: true, user: auth.setPassword(b.id, b.password) })
  }
  if (p === '/api/admin/users/delete') {
    const b = await readJson(req)
    if (b.id === ctx.user.id) return json(res, 400, { ok: false, error: '不能删除自己' })
    return json(res, 200, auth.removeUser(b.id))
  }
  if (p === '/api/admin/backup') {
    const name = `civilwar-full-${backup.stamp()}.tar.gz`
    const file = path.join(DATA_DIR, `.backup-${Date.now()}.tar.gz`)
    let clientGone = false
    let streaming = false
    const cleanup = () => {
      try {
        fs.unlinkSync(file)
      } catch (_) { /* ignore */ }
    }
    res.on('finish', cleanup)
    res.on('close', () => {
      if (!res.writableEnded) clientGone = true
      if (streaming) cleanup()
    })
    req.on('aborted', () => {
      clientGone = true
    })
    try {
      await backup.createFullBackup({ dataDir: DATA_DIR, rootDir: ROOT, db, outFile: file })
      // 用户在“服务器打包”阶段就取消时，打包结束后直接清理，不再开始传输
      if (clientGone || res.destroyed) {
        cleanup()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/gzip',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Content-Length': fs.statSync(file).size,
        'Cache-Control': 'no-store'
      })
      streaming = true
      if (clientGone || res.destroyed) {
        cleanup()
        return
      }
      const stream = fs.createReadStream(file)
      stream.on('error', cleanup)
      return stream.pipe(res)
    } catch (e) {
      cleanup()
      if (clientGone || res.destroyed) return
      return json(res, 500, { ok: false, error: '完整备份失败：' + (e.message || e) })
    }
  }
  if (p === '/api/admin/restore') {
    const buf = await readBody(req, 512 * 1024 * 1024)
    // 兼容旧的“只恢复数据库”备份
    if (buf.length >= 100 && buf.slice(0, 15).toString('latin1') === 'SQLite format 3') {
      const auto = path.join(DATA_DIR, `civilwar-before-restore-${Date.now()}.db`)
      const cur = path.join(DATA_DIR, 'civilwar.db')
      if (fs.existsSync(cur)) fs.copyFileSync(cur, auto)
      db.replaceDbFromBuffer(buf)
      invalidateDbCache()
      return json(res, 200, { ok: true, legacy: true, backup: path.basename(auto) })
    }
    const tmp = path.join(DATA_DIR, `.restore-${Date.now()}.tar.gz`)
    try {
      fs.writeFileSync(tmp, buf)
      const result = await backup.restoreFullBackup({ archiveFile: tmp, dataDir: DATA_DIR, rootDir: ROOT, db, auth })
      invalidateDbCache()
      return json(res, 200, { ok: true, ...result, relogin: true })
    } catch (e) {
      return json(res, 400, { ok: false, error: '完整恢复失败：' + (e.message || e) })
    } finally {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      } catch (_) { /* ignore */ }
    }
  }
  return json(res, 404, { ok: false, error: '未知的管理接口' })
}

// ---------------- 主路由 ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const p = url.pathname

  try {
    if (p === '/api/health') return json(res, 200, { ok: true, time: new Date().toISOString() })

    if (p.startsWith('/api/auth/')) return await handleAuth(req, res, url)
    if (p.startsWith('/api/admin/')) return await handleAdmin(req, res, url, makeRoleChecker(req))

    if (p === '/api/config') {
      const ctx = makeRoleChecker(req)
      return json(res, 200, {
        ok: true,
        version: process.env.APP_VERSION || '2.0.0',
        // 不返回服务器绝对路径，避免泄露部署目录
        role: ctx.role,
        user: ctx.user,
        guest_view: ['matches', 'ranking', 'players']
      })
    }

    // 截图上传
    if (p === '/api/upload' && req.method === 'POST') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以上传截图' })
      const buf = await readBody(req)
      if (!buf.length) return json(res, 400, { ok: false, error: '空文件' })
      const name = decodeURIComponent(req.headers['x-filename'] || 'shot.png')
      const id = saveUpload(buf, name)
      return json(res, 200, { ok: true, id, name })
    }

    if (p.startsWith('/api/image/')) {
      if (!requireLogin(req, res)) return
      const file = uploadPath(p.slice('/api/image/'.length))
      if (!file) return json(res, 404, { ok: false, error: '图片不存在' })
      return serveFile(res, file, 'private, max-age=86400')
    }

    // 历史截图（库里存的是路径，网页版按文件名到 shots / uploads 里找）
    if (p.startsWith('/api/shot/')) {
      if (!requireLogin(req, res)) return
      const hit = shotPath(decodeURIComponent(p.slice('/api/shot/'.length)))
      if (!hit) return json(res, 404, { ok: false, error: '截图不在服务器上' })
      return serveFile(res, hit, 'private, max-age=86400')
    }

    // 预览缩略图：/api/thumb/image/<id>?w=960 或 /api/thumb/shot/<name>?w=960
    if (p.startsWith('/api/thumb/image/') || p.startsWith('/api/thumb/shot/')) {
      if (!requireLogin(req, res)) return
      const isImage = p.startsWith('/api/thumb/image/')
      const raw = isImage
        ? p.slice('/api/thumb/image/'.length)
        : decodeURIComponent(p.slice('/api/thumb/shot/'.length))
      const source = isImage ? uploadPath(raw) : shotPath(raw)
      if (!source) return json(res, 404, { ok: false, error: '图片不存在' })
      const width = Math.max(240, Math.min(1600, Number(url.searchParams.get('w')) || 960))
      const thumb = await ensureThumb(source, width)
      if (!thumb) return serveFile(res, source, 'private, max-age=86400')
      return serveFile(res, thumb, 'private, max-age=604800')
    }

    // OCR 识别（单并发队列）
    if (p === '/api/ocr/status' && req.method === 'GET') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以识别截图' })
      return json(res, 200, { ok: true, ...ocrStatus(url.searchParams.get('requestId') || '') })
    }
    if (p === '/api/ocr/cancel') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以取消识别' })
      const body = await readJson(req)
      const cancelled = cancelOcr(body?.requestId || body?.request_id)
      return json(res, 200, { ok: true, cancelled })
    }
    if (p === '/api/ocr') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以识别截图' })
      const { ids } = await readJson(req)
      const files = (ids || []).map(uploadPath).filter(Boolean)
      if (!files.length) return json(res, 400, { ok: false, error: '没有有效图片' })
      const out = await enqueueOcr(files, { clientId: req.headers['x-ocr-request'] })
      return json(res, 200, { ok: true, results: out.results, queue: ocrStatus(req.headers['x-ocr-request']) })
    }

    // 双图解析
    if (p === '/api/parse/match') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以解析截图' })
      const body = await readJson(req)
      const base = body.base ? parseScreenshot(body.base) : null
      const adv = body.advanced ? parseScreenshot(body.advanced) : null
      try {
        const targets = []
        const baseFile = body.basePath ? uploadPath(body.basePath) : null
        const advFile = body.advancedPath ? uploadPath(body.advancedPath) : null
        if (base && baseFile) targets.push(...collectMissingCells(base, baseFile, base.width))
        if (adv && advFile) targets.push(...collectMissingCells(adv, advFile, adv.width))
        if (targets.length) {
          const rectFile = path.join(DATA_DIR, `.rects-${Date.now()}.json`)
          fs.writeFileSync(rectFile, JSON.stringify(targets), 'utf8')
          const out = await runPy(path.join(ROOT, 'ocr', 'ocr_main.py'), ['--rects', rectFile], 120000)
          fs.unlinkSync(rectFile)
          const cells = out.cells || []
          const fill = cells.filter((c) => String(c.id).startsWith('red:') || String(c.id).startsWith('blue:'))
          applyCellResults(base, fill)
          applyCellResults(adv, fill)
        }
      } catch (e) {
        console.warn('补识别跳过:', e.message)
      }
      const merged = mergeParsed(base, adv)
      merged.baseRaw = base
      merged.advancedRaw = adv
      return json(res, 200, { ok: true, data: merged })
    }

    // AI 文本解析
    if (p === '/api/parse/text') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以录入对局' })
      const { text } = await readJson(req)
      if (!text || !String(text).trim()) return json(res, 200, { ok: false, error: '请先粘贴文字内容', players: [], warnings: [] })
      return json(res, 200, parseText(String(text), db.listChampions()))
    }

    // 头像匹配英雄
    if (p === '/api/avatars') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以识别头像' })
      const libDir = avatarLibDir()
      if (!libDir) return json(res, 400, { ok: false, error: '没有找到英雄头像库' })
      const body = await readJson(req)
      const images = []
      for (const img of (body && body.images) || []) {
        const file = img && img.path ? uploadPath(img.path) : null
        if (!file) continue
        const rows = avatarRowsFromOcr(img.ocr)
        if (!rows.length) continue
        images.push({ path: file, rows })
      }
      if (!images.length) return json(res, 200, { ok: true, images: [], note: '截图中没有找到选手名行' })
      const reqFile = path.join(DATA_DIR, `.avatar-req-${Date.now()}.json`)
      fs.writeFileSync(reqFile, JSON.stringify({ images }), 'utf8')
      try {
        const out = await runPy(path.join(ROOT, 'ocr', 'avatar_match.py'), ['--lib', libDir, '--input', reqFile], 120000)
        out.libDir = libDir
        out.count = images.length
        return json(res, 200, out)
      } finally {
        try {
          fs.unlinkSync(reqFile)
        } catch (_) {}
      }
    }

    // 数据库统一入口
    if (p.startsWith('/api/db/')) {
      const action = p.slice('/api/db/'.length)
      const ctx = makeRoleChecker(req)
      if (!perms.known(action)) return json(res, 400, { ok: false, error: '未知的数据库操作: ' + action })
      if (!ctx.allow(action)) {
        const need = perms.ACTION_ROLE[action]
        return json(res, 403, {
          ok: false,
          error: need === 'super_admin' ? '该操作需要总管理员权限' : '该操作需要管理员权限'
        })
      }
      const payload = req.method === 'POST' ? await readJson(req) : {}
      const cached = dbCacheGet(action, payload)
      if (cached !== undefined) return json(res, 200, { ok: true, data: cached })

      // 赛季内写操作：服务端强制校验白名单，不能只靠前端隐藏按钮
      if (perms.isSeasonAction(action)) {
        const targets = seasonTargetsOf(action, payload)
        const denied = targets.find((s) => !ctx.canSeason(s))
        if (denied) {
          return json(res, 403, { ok: false, error: `没有赛季「${denied}」的管理权限` })
        }
      }

      if (action === 'addSeason') {
        const name = String((typeof payload === 'string' ? payload : payload && payload.name) || '').trim()
        if (!name) return json(res, 400, { ok: false, error: '赛季名称不能为空' })
        const existed = (await db.listSeasons()).some((s) => String(s.name).trim() === name)
        if (existed && !ctx.isSuper) {
          return json(res, 400, { ok: false, error: '赛季已存在，请联系总管理员分配权限' })
        }
        const result = await db.addSeason(name)
        if (!ctx.isSuper) {
          // 创建成功即拥有该赛季；失败则回滚这个空赛季，避免建了却无法管理
          try {
            auth.addSeasonPermission(ctx.user.id, name)
          } catch (e) {
            try {
              await db.deleteSeason(name)
            } catch (_) { /* ignore */ }
            return json(res, 500, { ok: false, error: '赛季创建后授权失败：' + (e.message || e) })
          }
        }
        invalidateDbCache()
        return json(res, 200, { ok: true, data: result, season: name, seasons: (auth.userFromRequest(req) || {}).seasons || [] })
      }

      const result = await db[action](payload)
      if (DB_CACHE_ACTIONS.has(action)) dbCacheSet(action, payload, result)
      if (DB_WRITE_ACTIONS.has(action)) invalidateDbCache()
      if (action === 'deleteSeason') {
        const name = String((typeof payload === 'string' ? payload : payload && payload.name) || '').trim()
        if (name) auth.removeSeasonFromAll(name)
      }
      return json(res, 200, { ok: true, data: result })
    }

    // 静态资源（SPA）
    if (req.method === 'GET') {
      let rel = decodeURIComponent(p)
      if (rel === '/' || rel === '') rel = '/index.html'
      const file = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''))
      if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { ok: false, error: 'forbidden' })
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        const isAsset = rel.startsWith('/assets/')
        return serveFile(res, file, isAsset ? 'public, max-age=31536000, immutable' : 'no-cache')
      }
      return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), 'no-cache')
    }

    return json(res, 404, { ok: false, error: 'not found' })
  } catch (e) {
    console.error('[api]', p, e)
    return json(res, 500, { ok: false, error: e.message || String(e) })
  }
})

async function main() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  // 首次启动：如果 data 目录里没有库，就用 web/data/seed/civilwar.db 作为初始数据
  const dbFile = path.join(DATA_DIR, 'civilwar.db')
  const seed = path.join(WEB_DIR, 'seed', 'civilwar.db')
  if (!fs.existsSync(dbFile) && fs.existsSync(seed)) {
    fs.copyFileSync(seed, dbFile)
    console.log('已用初始数据库初始化：', dbFile)
  }
  await db.init(DATA_DIR)
  const um = auth.init(DATA_DIR)
  // 环境变量初始化总管理员（可选）
  if (process.env.ADMIN_USER && process.env.ADMIN_PASS && um.count === 0) {
    auth.createUser(process.env.ADMIN_USER, process.env.ADMIN_PASS, 'super_admin')
    console.log('已按环境变量创建总管理员：', process.env.ADMIN_USER)
  }
  console.log(`账号数：${auth.count()}（第一个注册的用户会自动成为总管理员）`)
  server.listen(PORT, () => {
    console.log(`内战助手 · 网页版已启动：http://127.0.0.1:${PORT}`)
    console.log('数据目录：', DATA_DIR)
    warmupOcr()
  })
}

main().catch((e) => {
  console.error('启动失败：', e)
  process.exit(1)
})
