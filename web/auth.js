// 极简账号体系：JSON 存储 + scrypt 口令 + HMAC 签名 Cookie（无第三方依赖）
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const COOKIE = 'cw_session'
const MAX_AGE = 30 * 24 * 3600 * 1000 // 30 天

let dataDir = ''
let usersFile = ''
let secret = ''
let users = []

function scrypt(password, salt) {
  return crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64).toString('hex')
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

function loadSecret(dir) {
  const f = path.join(dir, 'secret.key')
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim()
  const s = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(f, s, { mode: 0o600 })
  return s
}

function persist() {
  const tmp = usersFile + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), 'utf8')
  fs.renameSync(tmp, usersFile)
}

function normalizeRole(role) {
  if (role === 'super_admin') return 'super_admin'
  if (role === 'admin') return 'admin'
  return 'guest'
}

function normalizeSeasons(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((v) => String(v || '').trim()).filter(Boolean))].slice(0, 200)
}

function superUsers() {
  return users.filter((u) => normalizeRole(u.role) === 'super_admin')
}

// 只保留一个总管理员；历史 admin 里优先把 levi6y 提升为总管理员
function ensureSingleSuper() {
  let supers = superUsers()
  if (supers.length > 1) {
    const keep = supers.find((u) => String(u.username).toLowerCase() === 'levi6y') || supers[0]
    for (const u of supers) {
      if (u !== keep) u.role = 'admin'
    }
    supers = [keep]
  }
  if (!supers.length) {
    const preferred =
      users.find(
        (u) => String(u.username).toLowerCase() === 'levi6y' && normalizeRole(u.role) === 'admin'
      ) || users.find((u) => normalizeRole(u.role) === 'admin')
    if (preferred) {
      preferred.role = 'super_admin'
      preferred.seasons = []
    }
  }
}

function normalizeUsers() {
  for (const u of users) {
    u.role = normalizeRole(u.role)
    u.seasons = u.role === 'admin' ? normalizeSeasons(u.seasons) : []
  }
  ensureSingleSuper()
}

function init(dir) {
  dataDir = dir
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  usersFile = path.join(dir, 'users.json')
  secret = loadSecret(dir)
  if (fs.existsSync(usersFile)) {
    try {
      users = JSON.parse(fs.readFileSync(usersFile, 'utf8'))
      if (!Array.isArray(users)) users = []
    } catch (_) {
      users = []
    }
  } else {
    users = []
  }
  normalizeUsers()
  persist()
  return { count: users.length }
}

function publicUser(u) {
  if (!u) return null
  const role = normalizeRole(u.role)
  return {
    id: u.id,
    username: u.username,
    role,
    is_super: role === 'super_admin',
    seasons: role === 'admin' ? normalizeSeasons(u.seasons) : [],
    created_at: u.created_at,
    last_login: u.last_login || null
  }
}

function findByName(name) {
  const key = String(name || '').trim().toLowerCase()
  return users.find((u) => u.username.toLowerCase() === key) || null
}

function findById(id) {
  return users.find((u) => u.id === id) || null
}

function createUser(username, password, role = 'guest', seasons = []) {
  const name = String(username || '').trim()
  if (name.length < 2 || name.length > 20) throw new Error('用户名需 2~20 个字符')
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(name)) throw new Error('用户名只能包含中英文、数字、下划线、点、横线')
  if (String(password || '').length < 6) throw new Error('密码至少 6 位')
  if (findByName(name)) throw new Error('用户名已存在')

  const normalized = normalizeRole(role)
  if (normalized === 'super_admin' && superUsers().length > 0) {
    throw new Error('只能有一个总管理员')
  }
  const salt = crypto.randomBytes(16).toString('hex')
  const u = {
    id: crypto.randomUUID(),
    username: name,
    role: normalized,
    seasons: normalized === 'admin' ? normalizeSeasons(seasons) : [],
    salt,
    hash: scrypt(password, salt),
    created_at: new Date().toISOString()
  }
  users.push(u)
  persist()
  return publicUser(u)
}

function verify(username, password) {
  const u = findByName(username)
  if (!u) return null
  if (!safeEqual(scrypt(password, u.salt), u.hash)) return null
  u.last_login = new Date().toISOString()
  persist()
  return publicUser(u)
}

function setPassword(id, password) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  if (String(password || '').length < 6) throw new Error('密码至少 6 位')
  u.salt = crypto.randomBytes(16).toString('hex')
  u.hash = scrypt(password, u.salt)
  persist()
  return publicUser(u)
}

function setPermissions(id, { role, seasons } = {}) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  const nextRole = normalizeRole(role)
  if (nextRole === 'super_admin' && normalizeRole(u.role) !== 'super_admin') {
    throw new Error('只能有一个总管理员')
  }
  if (normalizeRole(u.role) === 'super_admin' && nextRole !== 'super_admin') {
    throw new Error('不能降级总管理员')
  }
  u.role = nextRole
  u.seasons = nextRole === 'admin' ? normalizeSeasons(seasons) : []
  persist()
  return publicUser(u)
}

function setRole(id, role) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  return setPermissions(id, {
    role,
    seasons: role === 'admin' ? u.seasons || [] : []
  })
}

function removeUser(id) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  if (normalizeRole(u.role) === 'super_admin') {
    throw new Error('不能删除总管理员')
  }
  users = users.filter((x) => x.id !== id)
  persist()
  return { ok: true }
}

function addSeasonPermission(id, season) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  if (normalizeRole(u.role) === 'super_admin') return publicUser(u)
  if (normalizeRole(u.role) !== 'admin') throw new Error('只有管理员可以分配赛季')
  const name = String(season || '').trim()
  if (!name) throw new Error('赛季名称不能为空')
  u.seasons = normalizeSeasons([...(u.seasons || []), name])
  persist()
  return publicUser(u)
}

function removeSeasonFromAll(season) {
  const name = String(season || '').trim()
  if (!name) return
  let changed = false
  for (const u of users) {
    if (normalizeRole(u.role) !== 'admin') continue
    const next = (u.seasons || []).filter((s) => s !== name)
    if (next.length !== (u.seasons || []).length) {
      u.seasons = next
      changed = true
    }
  }
  if (changed) persist()
}

function list() {
  return users.map(publicUser)
}

function count() {
  return users.length
}

function reload() {
  return init(dataDir)
}

// ---------- Cookie 会话（无状态签名，重启后仍有效）----------
function sign(payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url')
}

function issueCookie(user) {
  const body = Buffer.from(JSON.stringify({ uid: user.id, exp: Date.now() + MAX_AGE })).toString('base64url')
  return `${COOKIE}=${body}.${sign(body)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(MAX_AGE / 1000)}`
}

function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

function parseCookies(header) {
  const out = {}
  String(header || '')
    .split(';')
    .forEach((part) => {
      const i = part.indexOf('=')
      if (i < 0) return
      out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
    })
  return out
}

function userFromRequest(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE]
  if (!raw) return null
  const dot = raw.lastIndexOf('.')
  if (dot < 0) return null
  const body = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  if (!safeEqual(sign(body), sig)) return null
  let payload = null
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch (_) {
    return null
  }
  if (!payload || !payload.uid || !payload.exp || payload.exp < Date.now()) return null
  return publicUser(findById(payload.uid))
}

function cookieName() {
  return COOKIE
}

module.exports = {
  init,
  reload,
  createUser,
  verify,
  setPassword,
  setRole,
  setPermissions,
  addSeasonPermission,
  removeSeasonFromAll,
  removeUser,
  list,
  count,
  findByName,
  issueCookie,
  clearCookie,
  userFromRequest,
  cookieName
}
