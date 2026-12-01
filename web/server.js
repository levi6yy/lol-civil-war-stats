// 内战助手 · 网页版服务端（零第三方依赖，Node >= 18）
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
const db = require('../electron/db')
const { parseScreenshot, mergeParsed, collectMissingCells, applyCellResults } = require('../electron/parser')
const { parseText } = require('../electron/text-parser')

const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
const PORT = Number(process.env.PORT || 8080)

// ---------------- 基础工具 ----------------
function acceptsGzip(req) {
  return !!req && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
}

function json(res, code, body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8')
  // 大于 1KB 的 JSON 走 gzip，手机端拉列表/详情明显更快
  const gz = raw.length > 1024 && acceptsGzip(res.req)
  const data = gz ? zlib.gzipSync(raw) : raw
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': data.length
  }
  if (gz) {
    headers['Content-Encoding'] = 'gzip'
    headers['Vary'] = 'Accept-Encoding'
  }
  res.writeHead(code, headers)
  res.end(data)
}

function readBody(req, limit = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('请求体过大（上限 32MB）'))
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
    const gz = zlib.gzipSync(fs.readFileSync(file))
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': gz.length,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      'Cache-Control': cache
    })
    res.end(gz)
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

function runPy(script, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(pythonPath(), [script, ...args], {
      cwd: ROOT,
      windowsHide: true,
      // 强制子进程用 UTF-8 输出，否则 Windows 默认代码页会把中文变成乱码
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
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

// ---------------- 账号与权限 ----------------
function makeRoleChecker(req) {
  const user = auth.userFromRequest(req)
  const role = user ? user.role : 'guest'
  return { user, role, allow: (action) => perms.can(role, action) }
}

async function handleAuth(req, res, url) {
  const p = url.pathname
  if (p === '/api/auth/me') {
    const user = auth.userFromRequest(req)
    return json(res, 200, { ok: true, user, role: user ? user.role : 'guest', can_register: auth.count() === 0 || process.env.ALLOW_REGISTER === '1' })
  }
  if (p === '/api/auth/login') {
    const { username, password } = await readJson(req)
    const user = auth.verify(username, password)
    if (!user) return json(res, 401, { ok: false, error: '用户名或密码不对' })
    res.setHeader('Set-Cookie', auth.issueCookie(user))
    return json(res, 200, { ok: true, user })
  }
  if (p === '/api/auth/register') {
    if (!(auth.count() === 0 || process.env.ALLOW_REGISTER === '1')) {
      return json(res, 403, { ok: false, error: '当前已关闭自助注册，请联系管理员开账号' })
    }
    const { username, password } = await readJson(req)
    // 账号即管理员：第一个注册的人自动成为管理员，之后要 ALLOW_REGISTER=1 才允许自助注册
    const user = auth.createUser(username, password, 'admin')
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
  if (!ctx.user || ctx.user.role !== 'admin') return json(res, 403, { ok: false, error: '需要管理员权限' })
  const p = url.pathname
  if (p === '/api/admin/users' && req.method === 'GET') {
    return json(res, 200, { ok: true, users: auth.list() })
  }
  if (p === '/api/admin/users' && req.method === 'POST') {
    const b = await readJson(req)
    const user = auth.createUser(b.username, b.password, b.role || 'user')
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
    const file = path.join(DATA_DIR, 'civilwar.db')
    if (!fs.existsSync(file)) return json(res, 404, { ok: false, error: '还没有数据库文件' })
    const stamp = new Date().toISOString().slice(0, 10)
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="civilwar-${stamp}.db"`,
      'Content-Length': fs.statSync(file).size
    })
    return fs.createReadStream(file).pipe(res)
  }
  if (p === '/api/admin/restore') {
    const buf = await readBody(req)
    if (buf.length < 100 || buf.slice(0, 15).toString('latin1') !== 'SQLite format 3') {
      return json(res, 400, { ok: false, error: '这不是 SQLite 数据库文件' })
    }
    const backup = path.join(DATA_DIR, `civilwar-before-restore-${Date.now()}.db`)
    const cur = path.join(DATA_DIR, 'civilwar.db')
    if (fs.existsSync(cur)) fs.copyFileSync(cur, backup)
    db.replaceDbFromBuffer(buf)
    return json(res, 200, { ok: true, backup: path.basename(backup) })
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
        dataDir: DATA_DIR,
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
      const file = uploadPath(p.slice('/api/image/'.length))
      if (!file) return json(res, 404, { ok: false, error: '图片不存在' })
      return serveFile(res, file, 'private, max-age=86400')
    }

    // 历史截图（库里存的是路径，网页版按文件名到 shots / uploads 里找）
    if (p.startsWith('/api/shot/')) {
      const name = path.basename(decodeURIComponent(p.slice('/api/shot/'.length)))
      const candidates = [path.join(DATA_DIR, 'shots', name), path.join(ROOT, 'shots', name), path.join(UPLOAD_DIR, name)]
      const hit = candidates.find((f) => fs.existsSync(f))
      if (!hit) return json(res, 404, { ok: false, error: '截图不在服务器上' })
      return serveFile(res, hit, 'private, max-age=86400')
    }

    // OCR 识别
    if (p === '/api/ocr') {
      const ctx = makeRoleChecker(req)
      if (!ctx.allow('saveMatch')) return json(res, 403, { ok: false, error: '只有管理员可以识别截图' })
      const { ids } = await readJson(req)
      const files = (ids || []).map(uploadPath).filter(Boolean)
      if (!files.length) return json(res, 400, { ok: false, error: '没有有效图片' })
      const out = await runPy(path.join(ROOT, 'ocr', 'ocr_main.py'), files)
      return json(res, 200, { ok: true, results: out.results })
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
          error: need === 'admin' ? '该操作需要管理员权限' : '请先登录后使用该功能'
        })
      }
      const payload = req.method === 'POST' ? await readJson(req) : {}
      const result = await db[action](payload)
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
  // 环境变量初始化管理员（可选）
  if (process.env.ADMIN_USER && process.env.ADMIN_PASS && um.count === 0) {
    auth.createUser(process.env.ADMIN_USER, process.env.ADMIN_PASS, 'admin')
    console.log('已按环境变量创建管理员：', process.env.ADMIN_USER)
  }
  console.log(`账号数：${auth.count()}（第一个注册的用户会自动成为管理员）`)
  server.listen(PORT, () => {
    console.log(`内战助手 · 网页版已启动：http://127.0.0.1:${PORT}`)
    console.log('数据目录：', DATA_DIR)
  })
}

main().catch((e) => {
  console.error('启动失败：', e)
  process.exit(1)
})
