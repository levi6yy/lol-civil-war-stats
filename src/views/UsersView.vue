<template>
  <div>
    <div class="page-head">
      <div>
        <div class="page-title">管理员账号</div>
        <div class="page-sub">只有管理员需要账号；游客不登录就能查看对局列表、排行榜、选手详情，也能切换评分模型</div>
      </div>
      <div style="display: flex; gap: 10px; align-items: center">
        <el-button size="small" @click="load"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
        <el-button size="small" type="primary" @click="openCreate">新建管理员</el-button>
      </div>
    </div>

    <div class="card">
      <el-table :data="users" size="small" style="width: 100%" v-loading="loading">
        <el-table-column label="用户名" min-width="160">
          <template #default="{ row }">
            <span style="font-weight: 600">{{ row.username }}</span>
          </template>
        </el-table-column>
        <el-table-column label="角色" width="120">
          <template #default>
            <el-tag type="danger" size="small" effect="dark">管理员</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="180">
          <template #default="{ row }">{{ fmtTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="最近登录" width="180">
          <template #default="{ row }">{{ row.last_login ? fmtTime(row.last_login) : '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" min-width="180">
          <template #default="{ row }">
            <el-button size="small" text @click="resetPwd(row)">重置密码</el-button>
            <el-button size="small" text type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
        <template #empty><div class="empty-tip">还没有管理员账号</div></template>
      </el-table>
      <div class="muted" style="font-size: 11.5px; margin-top: 10px">
        权限只有两级：游客（含未登录与所有非管理员）只能查看对局列表 / 综合排行榜 / 选手详情，并且可以切换评分模型；
        管理员拥有全部权限，包括录入、编辑、删除对局，选手绑定、权重与调参、导出、备份恢复。
      </div>
    </div>

    <el-dialog v-model="createOpen" title="新建管理员" width="380px">
      <div style="display: flex; flex-direction: column; gap: 10px">
        <el-input v-model="form.username" placeholder="用户名（2~20 字）" />
        <el-input v-model="form.password" type="password" show-password placeholder="初始密码（至少 6 位）" />
      </div>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="create">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'

const users = ref([])
const loading = ref(false)
const saving = ref(false)
const createOpen = ref(false)
const form = reactive({ username: '', password: '' })

function fmtTime(s) {
  if (!s) return '—'
  return String(s).replace('T', ' ').slice(0, 19)
}

async function api(path, body) {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const j = await r.json()
  if (!r.ok || !j.ok) throw new Error(j.error || '请求失败')
  return j
}

async function load() {
  loading.value = true
  try {
    const j = await api('/api/admin/users')
    users.value = j.users || []
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}

function openCreate() {
  Object.assign(form, { username: '', password: '' })
  createOpen.value = true
}

async function create() {
  saving.value = true
  try {
    await api('/api/admin/users', { ...form, role: 'admin' })
    ElMessage.success('已创建')
    createOpen.value = false
    await load()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}

async function resetPwd(row) {
  try {
    const { value } = await ElMessageBox.prompt(`给「${row.username}」设置新密码`, '重置密码', {
      inputPlaceholder: '至少 6 位',
      inputValidator: (v) => (v && v.length >= 6 ? true : '至少 6 位')
    })
    await api('/api/admin/users/password', { id: row.id, password: value })
    ElMessage.success('密码已重置')
  } catch (e) {
    if (e === 'cancel' || e === 'close') return
    ElMessage.error(e.message || String(e))
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`删除管理员「${row.username}」？该账号将无法再登录。`, '删除账号', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
    await api('/api/admin/users/delete', { id: row.id })
    ElMessage.success('已删除')
    await load()
  } catch (e) {
    if (e === 'cancel' || e === 'close') return
    ElMessage.error(e.message || String(e))
  }
}

onMounted(load)
</script>
