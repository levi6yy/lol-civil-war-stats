<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">选手绑定</h2>
      <span class="page-desc">一个选手可以对应多个游戏账号；绑定后排行榜、选手详情、对局列表都按选手名合并统计</span>
    </div>

    <div class="page-body">
      <el-row :gutter="14">
        <el-col :span="10">
          <div class="card" style="height: 100%">
            <div class="card-title">
              选手名单
              <span class="hint">{{ persons.length }} 人</span>
            </div>
            <div style="display: flex; gap: 8px; margin-bottom: 10px">
              <el-input
                v-model="newName"
                size="small"
                placeholder="输入选手名称，如：老王"
                maxlength="20"
                @keyup.enter="createPerson"
              />
              <el-button size="small" type="primary" @click="createPerson">新建</el-button>
            </div>
            <el-table
              :data="persons"
              size="small"
              border
              highlight-current-row
              max-height="560"
              @current-change="(r) => (currentPerson = r)"
            >
              <el-table-column label="选手" min-width="96">
                <template #default="{ row }">
                  <span style="font-weight: 600">{{ row.person_name }}</span>
                </template>
              </el-table-column>
              <el-table-column label="账号" width="54" align="center">
                <template #default="{ row }">
                  <span :class="row.account_count ? 'tag-win' : 'muted'">{{ row.account_count }}</span>
                </template>
              </el-table-column>
              <el-table-column v-if="!isMobile" label="场次 / 胜率" min-width="110" align="center">
                <template #default="{ row }">
                  <span>{{ row.games || 0 }} 场</span>
                  <span v-if="row.win_rate != null" :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'" style="margin-left: 6px">
                    {{ fmt(row.win_rate, 1) }}%
                  </span>
                  <span v-else class="muted" style="margin-left: 6px">—</span>
                </template>
              </el-table-column>
              <el-table-column label="操作" width="118" align="center">
                <template #default="{ row }">
                  <el-button size="small" text type="primary" style="padding: 0 4px" @click="rename(row)">
                    改名
                  </el-button>
                  <el-button size="small" text type="danger" style="padding: 0 4px; margin-left: 2px" @click="removePerson(row)">
                    删除
                  </el-button>
                </template>
              </el-table-column>
              <template #empty>
                <StatePanel type="empty" title="还没有选手" description="先在上面新建一个选手，再绑定游戏账号" compact />
              </template>
            </el-table>
          </div>
        </el-col>

        <el-col :span="14">
          <div class="card">
            <div class="card-title">
              账号总表
              <span class="hint">勾选账号后绑定到左侧选中的选手</span>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px">
              <el-input v-model="keyword" size="small" placeholder="搜索账号或选手" clearable style="width: 200px">
                <template #prefix><el-icon><Search /></el-icon></template>
              </el-input>
              <el-select
                v-model="bindTarget"
                size="small"
                style="width: 170px"
                clearable
                filterable
                placeholder="选择要绑定的选手"
              >
                <el-option v-for="p in persons" :key="p.person_id" :label="p.person_name" :value="p.person_id" />
              </el-select>
              <el-button
                size="small"
                type="primary"
                style="min-width: 88px"
                :disabled="!selectedIds.length || !bindTarget"
                @click="bind"
              >
                绑定{{ selectedIds.length ? '(' + selectedIds.length + ')' : '' }}
              </el-button>
              <el-button size="small" style="min-width: 84px" :disabled="!selectedIds.length" @click="unbind">
                解绑
              </el-button>
              <span style="flex: 1"></span>
              <span class="muted" style="font-size: 12px">共 {{ accounts.length }} 个账号</span>
            </div>

            <el-table
              ref="accountTable"
              :data="filteredAccounts"
              size="small"
              border
              max-height="560"
              @selection-change="onSelect"
            >
              <el-table-column type="selection" width="42" />
              <el-table-column label="游戏账号" min-width="150">
                <template #default="{ row }">
                  <span>{{ row.display_name || row.player_id }}</span>
                  <span v-if="row.tag" class="muted" style="font-size: 11px">#{{ row.tag }}</span>
                </template>
              </el-table-column>
              <el-table-column label="当前选手" width="150">
                <template #default="{ row }">
                  <el-tag v-if="row.person_name" size="small" type="warning" effect="plain">
                    {{ row.person_name }}
                  </el-tag>
                  <span v-else class="muted" style="font-size: 12px">未绑定</span>
                </template>
              </el-table-column>
              <el-table-column v-if="!isMobile" label="场次" width="64" align="center">
                <template #default="{ row }">{{ row.games || 0 }}</template>
              </el-table-column>
              <el-table-column v-if="!isMobile" label="胜率" width="76" align="center">
                <template #default="{ row }">
                  <span v-if="row.win_rate != null" :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'">
                    {{ fmt(row.win_rate, 1) }}%
                  </span>
                  <span v-else class="muted">—</span>
                </template>
              </el-table-column>
              <el-table-column v-if="!isMobile" label="场均评分" width="86" align="center">
                <template #default="{ row }">
                  <span style="color: var(--gold)">{{ row.avg_score != null ? fmt(row.avg_score, 1) : '—' }}</span>
                </template>
              </el-table-column>
              <template #empty>
                <StatePanel type="empty" title="还没有账号" description="先录入对局，系统会按游戏账号自动汇总" compact />
              </template>
            </el-table>

            <div class="muted" style="font-size: 11.5px; margin-top: 10px; line-height: 1.7">
              说明：一个账号同一时间只能属于一名选手，改绑即覆盖；解绑后该账号恢复为独立统计。
            </div>
          </div>
        </el-col>
      </el-row>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { db, fmt, ui } from '../api'
import { useIsMobile } from '../useMobile'
import StatePanel from '../components/StatePanel.vue'

const emit = defineEmits(['changed'])
const isMobile = useIsMobile()

const persons = ref([])
const accounts = ref([])
const newName = ref('')
const keyword = ref('')
const bindTarget = ref(null)
const currentPerson = ref(null)
const selectedIds = ref([])
const accountTable = ref(null)

const filteredAccounts = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return accounts.value
  return accounts.value.filter((a) =>
    [a.display_name, a.player_id, a.person_name].filter(Boolean).some((s) => String(s).toLowerCase().includes(k))
  )
})

function onSelect(rows) {
  selectedIds.value = rows.map((r) => r.player_id)
}

async function reload() {
  persons.value = await db('listPersons')
  accounts.value = await db('listAccounts')
  if (bindTarget.value && !persons.value.some((p) => p.person_id === bindTarget.value)) bindTarget.value = null
}

async function createPerson() {
  const name = newName.value.trim()
  if (!name) return ElMessage.warning('先输入选手名称')
  try {
    const r = await db('createPerson', { name })
    if (r.existed) ElMessage.info('该选手已存在，已选中')
    else ElMessage.success('已创建选手：' + name)
    newName.value = ''
    await reload()
    currentPerson.value = persons.value.find((p) => p.person_id === r.person.person_id) || null
    bindTarget.value = r.person.person_id
    emit('changed')
  } catch (e) {
    ElMessage.error(String(e.message || e))
  }
}

async function rename(row) {
  try {
    const { value } = await ElMessageBox.prompt('新的选手名称', '重命名选手', {
      inputValue: row.person_name,
      inputValidator: (v) => (!!String(v || '').trim() || '名称不能为空')
    })
    await db('renamePerson', { personId: row.person_id, name: String(value).trim() })
    ElMessage.success('已更新')
    await reload()
    emit('changed')
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(String(e.message || e))
  }
}

async function removePerson(row) {
  try {
    await ElMessageBox.confirm(
      `删除选手「${row.person_name}」？其名下 ${row.account_count} 个账号会解绑，但战绩不会删除。`,
      '删除选手',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch (e) {
    return
  }
  await db('deletePerson', { personId: row.person_id })
  ElMessage.success('已删除')
  await reload()
  emit('changed')
}

async function bind() {
  if (!bindTarget.value) return ElMessage.warning('先选择要绑定到的选手')
  const person = persons.value.find((p) => p.person_id === bindTarget.value)
  const already = accounts.value
    .filter((a) => selectedIds.value.includes(a.player_id) && a.person_id && a.person_id !== bindTarget.value)
    .map((a) => a.display_name)
  if (already.length) {
    try {
      await ElMessageBox.confirm(`账号 ${already.join('、')} 已绑定到其他选手，改绑后将合并到「${person?.person_name}」。`, '确认改绑', {
        type: 'warning',
        confirmButtonText: '改绑',
        cancelButtonText: '取消'
      })
    } catch (e) {
      return
    }
  }
  const r = await db('bindAccounts', { personId: bindTarget.value, playerIds: Array.from(selectedIds.value) })
  ElMessage.success(`已绑定 ${r.bound} 个账号到「${person?.person_name}」`)
  accountTable.value?.clearSelection()
  await reload()
  emit('changed')
}

async function unbind() {
  try {
    await ElMessageBox.confirm(`解绑所选 ${selectedIds.value.length} 个账号？解绑后按账号独立统计。`, '解绑账号', {
      type: 'warning',
      confirmButtonText: '解绑',
      cancelButtonText: '取消'
    })
  } catch (e) {
    return
  }
  const r = await db('unbindAccounts', { playerIds: Array.from(selectedIds.value) })
  ElMessage.success(`已解绑 ${r.unbound} 个账号`)
  accountTable.value?.clearSelection()
  await reload()
  emit('changed')
}

onMounted(async () => {
  await reload()
  if (ui.focusPerson) {
    currentPerson.value = persons.value.find((p) => p.person_id === ui.focusPerson) || null
    bindTarget.value = ui.focusPerson
    ui.focusPerson = null
  }
})
</script>
