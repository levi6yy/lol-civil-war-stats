// 登录态：网页版由服务端 Cookie 维持，桌面版恒为管理员
import { computed, reactive } from 'vue'

const state = reactive({
  ready: false,
  user: null, // { id, username, role }
  role: 'guest',
  canRegister: false,
  server: false,
  dataDir: ''
})

export const auth = state

export const isAdmin = computed(() => state.role === 'admin')
export const isUser = computed(() => state.role === 'user' || state.role === 'admin')
export const isGuest = computed(() => state.role === 'guest')

export async function refreshAuth() {
  try {
    if (window.api && window.api.authMe) {
      const r = await window.api.authMe()
      state.user = r.user
      state.role = r.role || (r.user ? r.user.role : 'guest')
      state.canRegister = !!r.can_register
      state.server = true
      return
    }
    // 网页版
    const r = await fetch('/api/auth/me', { credentials: 'same-origin' })
    const j = await r.json()
    state.user = j.user
    state.role = j.role || 'guest'
    state.canRegister = !!j.can_register
    state.server = true
  } catch (e) {
    // 桌面版（Electron）没有登录概念，直接当管理员
    state.user = { username: '本机用户', role: 'admin' }
    state.role = 'admin'
    state.server = false
  } finally {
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
