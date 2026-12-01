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
    persist()
  }
  return { count: users.length }
}

function publicUser(u) {
  if (!u) return null
  // 只有两级：admin（管理员）与 guest（游客/普通用户）；历史数据里的 user 统一按 guest 处理
  const role = u.role === 'admin' ? 'admin' : 'guest'
  return { id: u.id, username: u.username, role, created_at: u.created_at, last_login: u.last_login || null }
}

function findByName(name) {
  const key = String(name || '').trim().toLowerCase()
  return users.find((u) => u.username.toLowerCase() === key) || null
}

function findById(id) {
  return users.find((u) => u.id === id) || null
}

function createUser(username, password, role = 'admin') {
  const name = String(username || '').trim()
  if (name.length < 2 || name.length > 20) throw new Error('用户名需 2~20 个字符')
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(name)) throw new Error('用户名只能包含中英文、数字、下划线、点、横线')
  if (String(password || '').length < 6) throw new Error('密码至少 6 位')
  if (findByName(name)) throw new Error('用户名已存在')
  if (role !== 'guest') role = 'admin'
  const salt = crypto.randomBytes(16).toString('hex')
  const u = {
    id: crypto.randomUUID(),
    username: name,
    role,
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

function setRole(id, role) {
  if (!['guest', 'admin'].includes(role)) throw new Error('角色只能是 admin 或 guest')
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  // 至少保留一个管理员
  if (u.role === 'admin' && role !== 'admin' && users.filter((x) => x.role === 'admin').length <= 1) {
    throw new Error('至少要保留一个管理员')
  }
  u.role = role === 'admin' ? 'admin' : 'guest'
  persist()
  return publicUser(u)
}

function removeUser(id) {
  const u = findById(id)
  if (!u) throw new Error('用户不存在')
  if (u.role === 'admin' && users.filter((x) => x.role === 'admin').length <= 1) {
    throw new Error('至少要保留一个管理员')
  }
  users = users.filter((x) => x.id !== id)
  persist()
  return { ok: true }
}

function list() {
  return users.map(publicUser)
}

function count() {
  return users.length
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
  createUser,
  verify,
  setPassword,
  setRole,
  removeUser,
  list,
  count,
  findByName,
  issueCookie,
  clearCookie,
  userFromRequest,
  cookieName
}
