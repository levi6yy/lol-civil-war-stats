// 登录态：网页版由服务端 Cookie 维持，桌面版恒为总管理员
import { computed, reactive } from 'vue'

const state = reactive({
  ready: false,
  user: null, // { id, username, role, is_super, seasons }
  role: 'guest',
  seasons: [],
  canRegister: false,
  server: false,
  dataDir: ''
})

export const auth = state

export const isSuper = computed(() => state.role === 'super_admin')
export const isAdmin = computed(() => state.role === 'admin' || state.role === 'super_admin')
export const isUser = computed(() => state.role === 'user' || state.role === 'admin' || state.role === 'super_admin')
export const isGuest = computed(() => state.role === 'guest')

export function canManageSeason(season) {
  if (state.role === 'super_admin') return true
  if (state.role !== 'admin') return false
  const name = String(season || '').trim() || 'default'
  return Array.isArray(state.seasons) && state.seasons.includes(name)
}

export function roleText(role = state.role) {
  if (role === 'super_admin') return '总管理员'
  if (role === 'admin') return '管理员'
  if (role === 'user') return '普通用户'
  return '游客'
}

export async function refreshAuth() {
  let timer = null
  try {
    if (window.api && window.api.authMe) {
      const r = await window.api.authMe()
      state.user = r.user
      state.role = r.role || (r.user ? r.user.role : 'guest')
      state.seasons = (r.user && r.user.seasons) || []
      state.canRegister = !!r.can_register
      state.server = true
      return
    }
    // 网页版：登录态接口也要有上限，网络卡住时不能让首屏一直转圈
    const ctrl = new AbortController()
    timer = setTimeout(() => ctrl.abort(), 12000)
    const r = await fetch('/api/auth/me', { credentials: 'same-origin', signal: ctrl.signal })
    const j = await r.json()
    state.user = j.user
    state.role = j.role || 'guest'
    state.seasons = (j.user && j.user.seasons) || []
    state.canRegister = !!j.can_register
    state.server = true
  } catch (e) {
    // 网页版拿不到登录态时只能降级为游客；绝不能因为没有响应就当成桌面版总管理员。
    if (window.api && window.api.web) {
      state.user = null
      state.role = 'guest'
      state.seasons = []
      state.canRegister = false
      state.server = true
      return
    }
    // 桌面版（Electron）没有登录概念，直接当总管理员
    state.user = { username: '本机用户', role: 'super_admin', is_super: true, seasons: [] }
    state.role = 'super_admin'
    state.seasons = []
    state.server = false
  } finally {
    if (timer) clearTimeout(timer)
    state.ready = true
  }
}

export async function login(username, password) {
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ username, password })
  })
  const j = await r.json()
  if (!r.ok || !j.ok) throw new Error(j.error || '登录失败')
  await refreshAuth()
  return j.user
}

export async function register(username, password) {
  const r = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ username, password })
  })
  const j = await r.json()
  if (!r.ok || !j.ok) throw new Error(j.error || '注册失败')
  await refreshAuth()
  return j.user
}

export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
  await refreshAuth()
}

export async function changePassword(oldPassword, newPassword) {
  const r = await fetch('/api/auth/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ old_password: oldPassword, new_password: newPassword })
  })
  const j = await r.json()
  if (!r.ok || !j.ok) throw new Error(j.error || '修改失败')
  return true
}
