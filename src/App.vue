<template>
  <el-config-provider :locale="zhCn">
  <div class="app-shell">
    <div v-if="sidebarOpen" class="sidebar-mask" @click="sidebarOpen = false"></div>
    <aside class="sidebar" :class="{ open: sidebarOpen }">
      <div class="brand">
        <div class="brand-mark">内战</div>
        <div>
          <div class="brand-title">内战战绩统计</div>
          <div class="brand-sub">CIVIL WAR STATS</div>
        </div>
      </div>

      <div
        v-for="item in menus"
        :key="item.key"
        class="nav-item"
        :class="{ active: view === item.key }"
        @click="go(item.key)"
      >
        <el-icon><component :is="item.icon" /></el-icon>
        <span>{{ item.label }}</span>
        <span v-if="item.count != null" class="badge">{{ item.count }}</span>
      </div>

      <div class="sidebar-foot">
        <div v-if="auth.server" class="account-row">
          <template v-if="auth.user">
            <span class="who">{{ auth.user.username }}</span>
            <span class="role-badge" :class="'role-' + auth.role">{{ roleLabel }}</span>
          </template>
          <span v-else class="who">游客（只读，可切换评分模型）</span>
          <el-button v-if="!auth.user" size="small" type="primary" plain @click="openLogin">登录</el-button>
          <el-button v-else size="small" text @click="openAccount">账号</el-button>
        </div>
        <div class="muted-line">
          {{ auth.server ? '网页版 · 数据存服务器' : '本地离线运行 · 数据不上传' }}
        </div>
      </div>
    </aside>

    <main class="main">
      <header class="mobile-topbar">
        <el-button text circle aria-label="打开菜单" @click="sidebarOpen = true">
          <el-icon :size="20"><Menu /></el-icon>
        </el-button>
        <span class="mobile-title">内战战绩统计</span>
        <span style="flex: 1"></span>
        <el-button v-if="!auth.user" size="small" type="primary" plain @click="openLogin">登录</el-button>
      </header>

      <div v-if="booting" class="boot-screen">
        <div class="boot-brand">
          <div class="brand-mark">内战</div>
          <div>
            <div class="brand-title">内战战绩统计</div>
            <div class="brand-sub">正在连接服务器…</div>
          </div>
        </div>
        <div class="boot-panel">
          <div class="boot-line boot-line-title"></div>
          <div class="boot-line boot-line-sub"></div>
          <el-skeleton :rows="5" animated />
        </div>
      </div>
      <!-- 公共页缓存：保留筛选和滚动位置，数据版本变化时由各页 onActivated 刷新 -->
      <transition name="page-switch" mode="out-in">
        <keep-alive :include="['DataView', 'MatchesView', 'RankingView', 'PlayersView']">
          <component :is="currentView" :key="view" @navigate="go" @changed="refreshCounts" />
        </keep-alive>
      </transition>
    </main>

    <!-- 登录 / 注册 -->
    <el-dialog v-model="loginOpen" :title="tab === 'login' ? '登录' : '注册账号'" width="min(92vw, 380px)" append-to-body>
      <el-tabs v-model="tab" v-if="auth.canRegister">
        <el-tab-pane label="登录" name="login" />
        <el-tab-pane label="注册" name="register" />
      </el-tabs>
      <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 6px">
        <el-input v-model="form.username" placeholder="用户名" autocomplete="username" />
        <el-input v-model="form.password" type="password" show-password placeholder="密码（至少 6 位）" autocomplete="current-password" @keyup.enter="submit" />
        <el-input v-if="tab === 'register'" v-model="form.password2" type="password" show-password placeholder="再输一次密码" />
        <div v-if="tab === 'register'" class="muted" style="font-size: 11.5px">
          第一个注册的账号会成为总管理员，之后自助注册的都是游客（只读）。
        </div>
      </div>
      <template #footer>
        <el-button @click="loginOpen = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">{{ tab === 'login' ? '登录' : '注册并登录' }}</el-button>
      </template>
    </el-dialog>

    <!-- 账号信息 -->
    <el-dialog v-model="accountOpen" title="账号" width="min(92vw, 380px)" append-to-body>
      <div v-if="auth.user" style="display: flex; flex-direction: column; gap: 10px">
        <div>用户名：<b>{{ auth.user.username }}</b></div>
        <div>角色：{{ roleLabel }}</div>
        <el-divider style="margin: 6px 0" />
        <div class="muted" style="font-size: 12px">修改密码</div>
        <el-input v-model="pwd.old" type="password" show-password placeholder="当前密码" />
        <el-input v-model="pwd.next" type="password" show-password placeholder="新密码（至少 6 位）" />
      </div>
      <template #footer>
        <el-button type="danger" plain @click="doLogout">退出登录</el-button>
        <el-button @click="accountOpen = false">关闭</el-button>
        <el-button type="primary" :loading="submitting" @click="doChangePwd">保存新密码</el-button>
      </template>
    </el-dialog>
  </div>
  </el-config-provider>
</template>

<script setup>
import { computed, defineAsyncComponent, onMounted, provide, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import { db } from './api'
import { auth, refreshAuth, login, register, logout, changePassword, isAdmin, isSuper, roleText } from './auth'

// 页面按需加载：首屏只拉当前页，其余页面在切换时再载入
const ImportView = defineAsyncComponent(() => import('./views/ImportView.vue'))
const MatchesView = defineAsyncComponent(() => import('./views/MatchesView.vue'))
const RankingView = defineAsyncComponent(() => import('./views/RankingView.vue'))
const PlayersView = defineAsyncComponent(() => import('./views/PlayersView.vue'))
const PersonsView = defineAsyncComponent(() => import('./views/PersonsView.vue'))
const DataView = defineAsyncComponent(() => import('./views/DataView.vue'))
const UsersView = defineAsyncComponent(() => import('./views/UsersView.vue'))

const view = ref('ranking')
const booting = ref(true)
const sidebarOpen = ref(false)
const dataVersion = ref(0)
const matchCount = ref(0)
const playerCount = ref(0)

const loginOpen = ref(false)
const accountOpen = ref(false)
const tab = ref('login')
const submitting = ref(false)
const form = ref({ username: '', password: '', password2: '' })
const pwd = ref({ old: '', next: '' })

const roleLabel = computed(() => roleText(auth.role))

const menus = computed(() => {
  const all = [
    { key: 'import', label: '对局录入', icon: 'UploadFilled', admin: true },
    { key: 'matches', label: '对局列表', icon: 'Tickets', count: matchCount.value || null },
    { key: 'ranking', label: '综合排行榜', icon: 'Trophy' },
    { key: 'players', label: '选手详情', icon: 'User', count: playerCount.value || null },
    { key: 'persons', label: '选手绑定', icon: 'Link', admin: true },
    { key: 'data', label: '数据管理', icon: 'SetUp', superOnly: true },
    { key: 'users', label: '用户管理', icon: 'Avatar', superOnly: true, webOnly: true }
  ]
  return all.filter((m) => {
    if (m.webOnly && !auth.server) return false
    if (m.superOnly) return isSuper.value
    return m.admin ? isAdmin.value : true
  })
})

const views = {
  import: ImportView,
  matches: MatchesView,
  ranking: RankingView,
  players: PlayersView,
  persons: PersonsView,
  data: DataView,
  users: UsersView
}
const currentView = computed(() => views[view.value] || MatchesView)

// 权限变化时把停留在越权页面的人拉回可看页面
watch(
  [view, () => auth.role, () => auth.seasons.join('|')],
  () => {
    if (!menus.value.some((m) => m.key === view.value)) view.value = 'matches'
  },
  { immediate: true }
)

function go(key) {
  view.value = key
  sidebarOpen.value = false
}

function openLogin() {
  tab.value = 'login'
  loginOpen.value = true
}

function openAccount() {
  pwd.value = { old: '', next: '' }
  accountOpen.value = true
}

async function submit() {
  submitting.value = true
  try {
    if (tab.value === 'login') {
      await login(form.value.username.trim(), form.value.password)
      ElMessage.success('已登录')
    } else {
      if (form.value.password !== form.value.password2) throw new Error('两次输入的密码不一致')
      await register(form.value.username.trim(), form.value.password)
      ElMessage.success('注册成功')
    }
    loginOpen.value = false
    form.value = { username: '', password: '', password2: '' }
    await afterAuthChange()
  } catch (e) {
    ElMessage.error(e.message || '操作失败')
  } finally {
    submitting.value = false
  }
}

async function doLogout() {
  await logout()
  accountOpen.value = false
  ElMessage.success('已退出')
  await afterAuthChange()
}

async function doChangePwd() {
  submitting.value = true
  try {
    await changePassword(pwd.value.old, pwd.value.next)
    ElMessage.success('密码已更新')
    pwd.value = { old: '', next: '' }
  } catch (e) {
    ElMessage.error(e.message || '修改失败')
  } finally {
    submitting.value = false
  }
}

async function afterAuthChange() {
  if (!menus.value.some((m) => m.key === view.value)) view.value = 'matches'
  await refreshCounts()
}

async function refreshCounts() {
  try {
    const o = await db('overview')
    matchCount.value = o?.matches?.c || 0
    playerCount.value = o?.players?.c || 0
  } catch (e) {
    /* ignore */
  } finally {
    // 任何写操作后 refreshCounts 都会被调用；公共页据此判断是否需要重新拉数据
    dataVersion.value += 1
  }
}

provide('refreshCounts', refreshCounts)
provide('dataVersion', dataVersion)

onMounted(async () => {
  // 登录态和版本信息决定首屏能不能用；计数属于装饰信息，放后台加载，不拖住首屏。
  await refreshAuth()
  booting.value = false
  refreshCounts()
})
</script>
