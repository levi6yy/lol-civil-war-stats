<template>
  <div class="view-main">
    <div class="page-head">
      <div>
        <div class="page-title">用户与权限</div>
        <div class="page-sub">
          总管理员拥有全部权限；普通管理员只能管理被授权的赛季，也可以自己新建赛季并自动获得该赛季权限
        </div>
      </div>
      <div style="display: flex; gap: 10px; align-items: center">
        <el-button size="small" @click="load"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
        <el-button size="small" type="primary" @click="openCreate">新建账号</el-button>
      </div>
    </div>

    <div class="card">
      <el-table :data="users" size="small" style="width: 100%" v-loading="loading">
        <el-table-column label="用户名" min-width="150">
          <template #default="{ row }">
            <span style="font-weight: 600">{{ row.username }}</span>
            <el-tag v-if="row.is_super" size="small" type="warning" effect="dark" style="margin-left: 8px">总管理员</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="角色" width="120">
          <template #default="{ row }">
            <el-tag :type="row.role === 'super_admin' ? 'warning' : row.role === 'admin' ? 'danger' : 'info'" size="small" effect="dark">
              {{ roleText(row.role) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="可管理赛季" min-width="220">
          <template #default="{ row }">
            <template v-if="row.role === 'super_admin'"><span class="muted">全部赛季</span></template>
            <template v-else-if="row.role === 'admin' && row.seasons && row.seasons.length">
              <el-tag v-for="s in row.seasons" :key="s" size="small" effect="plain" style="margin: 2px 5px 2px 0">{{ s }}</el-tag>
            </template>
            <span v-else class="muted">未分配（只读）</span>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="170">
          <template #default="{ row }">{{ fmtTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="最近登录" width="170">
          <template #default="{ row }">{{ row.last_login ? fmtTime(row.last_login) : '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" min-width="240">
          <template #default="{ row }">
            <el-button v-if="row.role !== 'super_admin'" size="small" text type="primary" @click="openPermission(row)">分配权限</el-button>
            <el-button size="small" text @click="resetPwd(row)">重置密码</el-button>
            <el-button v-if="row.role !== 'super_admin'" size="small" text type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <StatePanel type="empty" title="还没有账号" description="第一个注册的账号会自动成为总管理员" compact />
        </template>
      </el-table>
      <div class="muted" style="font-size: 11.5px; margin-top: 10px; line-height: 1.7">
        游客：只读对局列表、排行榜、选手详情，可切换评分模型。<br />
        普通管理员：全站只读；被授权赛季可录入、编辑、删除对局；选手绑定与总管理员相同；可新建赛季并自动获得该赛季。不能删除赛季、不能分配权限。<br />
        总管理员：全部赛季和全部功能，包括用户与赛季授权、评分设置、英雄字典、完整备份与恢复。总管理员账号不能删除或降级。
      </div>
    </div>

    <el-dialog v-model="createOpen" title="新建账号" width="min(92vw, 440px)">
      <div style="display: flex; flex-direction: column; gap: 12px">
        <el-input v-model="form.username" placeholder="用户名（2~20 字）" />
        <el-input v-model="form.password" type="password" show-password placeholder="初始密码（至少 6 位）" />
        <div>
          <div class="muted" style="font-size: 12px; margin-bottom: 5px">角色</div>
          <el-select v-model="form.role" style="width: 100%" @change="onCreateRoleChange">
            <el-option label="普通管理员（按赛季授权）" value="admin" />
            <el-option label="游客（只读）" value="guest" />
          </el-select>
        </div>
        <div v-if="form.role === 'admin'">
          <div class="muted" style="font-size: 12px; margin-bottom: 5px">初始可管理赛季（可稍后再分配）</div>
          <el-select v-model="form.seasons" multiple filterable style="width: 100%" placeholder="不选则暂时只读">
            <el-option v-for="s in seasonNames" :key="s" :label="s" :value="s" />
          </el-select>
        </div>
      </div>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="create">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="permOpen" :title="`分配权限 · ${permForm.username}`" width="min(92vw, 460px)">
      <div style="display: flex; flex-direction: column; gap: 12px">
        <div>
          <div class="muted" style="font-size: 12px; margin-bottom: 5px">角色</div>
          <el-select v-model="permForm.role" style="width: 100%" @change="onPermRoleChange">
            <el-option label="普通管理员（按赛季授权）" value="admin" />
            <el-option label="游客（只读）" value="guest" />
          </el-select>
        </div>
        <div v-if="permForm.role === 'admin'">
          <div class="muted" style="font-size: 12px; margin-bottom: 5px">可管理赛季（可多选）</div>
          <el-select v-model="permForm.seasons" multiple filterable style="width: 100%" placeholder="不选则只能只读">
            <el-option v-for="s in seasonNames" :key="s" :label="s" :value="s" />
          </el-select>
        </div>
        <div class="muted" style="font-size: 11.5px; line-height: 1.6">
          授权只影响录入、编辑、删除对局和修改对局赛季；选手绑定所有管理员相同。总管理员始终拥有全部赛季。
        </div>
      </div>
      <template #footer>
        <el-button @click="permOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="savePermissions">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { db } from '../api'
import { roleText } from '../auth'
import StatePanel from '../components/StatePanel.vue'

const users = ref([])
const seasonNames = ref([])
const loading = ref(false)
const saving = ref(false)
const createOpen = ref(false)
const permOpen = ref(false)
const form = reactive({ username: '', password: '', role: 'admin', seasons: [] })
const permForm = reactive({ id: '', username: '', role: 'admin', seasons: [] })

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

async function loadSeasons() {
  try {
    const list = await db('listSeasons')
    seasonNames.value = (list || []).map((s) => (typeof s === 'string' ? s : s.name)).filter(Boolean)
  } catch (_) {
    seasonNames.value = []
  }
}

async function load() {
  loading.value = true
  try {
    const j = await api('/api/admin/users')
    users.value = j.users || []
    await loadSeasons()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    loading.value = false
  }
}

function openCreate() {
  Object.assign(form, { username: '', password: '', role: 'admin', seasons: [] })
  createOpen.value = true
}

function onCreateRoleChange() {
  if (form.role !== 'admin') form.seasons = []
}

async function create() {
  saving.value = true
  try {
    await api('/api/admin/users', {
      username: form.username,
      password: form.password,
      role: form.role,
      seasons: form.role === 'admin' ? form.seasons : []
    })
    ElMessage.success('已创建')
    createOpen.value = false
    await load()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}

function openPermission(row) {
  Object.assign(permForm, {
    id: row.id,
    username: row.username,
    role: row.role === 'guest' ? 'guest' : 'admin',
    seasons: [...(row.seasons || [])]
  })
  permOpen.value = true
}

function onPermRoleChange() {
  if (permForm.role !== 'admin') permForm.seasons = []
}

async function savePermissions() {
  saving.value = true
  try {
    await api('/api/admin/users/permissions', {
      id: permForm.id,
      role: permForm.role,
      seasons: permForm.role === 'admin' ? permForm.seasons : []
    })
    ElMessage.success('权限已更新，下一次请求生效')
    permOpen.value = false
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
    await ElMessageBox.confirm(`删除账号「${row.username}」？该账号将无法再登录。`, '删除账号', {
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
