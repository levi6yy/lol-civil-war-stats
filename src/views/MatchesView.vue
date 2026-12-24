<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">对局列表</h2>
      <span class="page-desc">全部历史对局，支持按赛季、选手、关键词筛选并查看单局明细</span>
    </div>

    <div class="page-body" ref="pageBodyRef" @scroll.passive="rememberScroll">
      <div class="card">
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px">
          <el-input
            v-model="filters.keyword"
            placeholder="搜索时间、选手或账号"
            size="small"
            style="width: 220px"
            clearable
            @input="scheduleLoad"
          >
            <template #prefix><el-icon><Search /></el-icon></template>
          </el-input>
          <el-select v-model="filters.season" size="small" style="width: 140px" @change="scheduleLoad">
            <el-option label="全部赛季" value="all" />
            <el-option v-for="s in seasons" :key="s.name" :label="s.name" :value="s.name" />
          </el-select>
          <el-select v-model="filters.position" size="small" style="width: 120px" clearable placeholder="全部位置" @change="scheduleLoad">
            <el-option v-for="p in POSITIONS" :key="p" :label="p" :value="p" />
          </el-select>
          <el-select
            v-model="filters.champion"
            size="small"
            style="width: 150px"
            clearable
            filterable
            placeholder="全部英雄"
            @change="scheduleLoad"
          >
            <el-option v-for="c in champions" :key="c.champion_name" :label="c.champion_name" :value="c.champion_name" />
          </el-select>
          <span style="flex: 1"></span>
          <el-button v-if="isAdmin" size="small" @click="createSeason"><el-icon><Plus /></el-icon><span>新建赛季</span></el-button>
          <el-button size="small" @click="load"><el-icon><Refresh /></el-icon><span>刷新</span></el-button>
          <el-button v-if="isAdmin" size="small" @click="exportList">导出列表</el-button>
        </div>

        <el-table
          v-if="!isMobile"
          v-loading="loading"
          element-loading-text="正在加载对局…"
          :data="rows"
          size="small"
          border
          style="width: 100%"
          @row-dblclick="openDetail"
        >
          <el-table-column label="#" width="48">
            <template #default="{ $index }">{{ (page - 1) * pageSize + $index + 1 }}</template>
          </el-table-column>
          <el-table-column label="对局时间" width="150">
            <template #default="{ row }">
              <span class="mono">{{ row.match_time || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="时长" width="72">
            <template #default="{ row }">{{ row.duration ? row.duration + ' 分' : '—' }}</template>
          </el-table-column>
          <el-table-column label="比分（败/胜）" width="120">
            <template #default="{ row }">
              <span class="mono tag-lose">{{ row.team_red_kills }}</span>
              <span class="muted"> : </span>
              <span class="mono tag-win">{{ row.team_blue_kills }}</span>
            </template>
          </el-table-column>
          <el-table-column label="赛季" width="120">
            <template #default="{ row }">
              <el-select
                v-if="editingSeasonId === row.match_id"
                v-model="seasonDraft"
                size="small"
                filterable
                :allow-create="isSuper"
                default-first-option
                style="width: 104px"
                @change="commitSeason(row)"
                @visible-change="(v) => !v && (editingSeasonId = null)"
              >
                <el-option v-for="s in seasonOptionsForEdit" :key="s.name" :label="s.name" :value="s.name" />
              </el-select>
              <el-tag
                v-else
                size="small"
                effect="plain"
                :style="canManageSeason(row.season) ? 'cursor: pointer' : ''"
                :title="canManageSeason(row.season) ? '点击修改赛季' : '没有该赛季的管理权限'"
                @click="startSeasonEdit(row)"
              >
                {{ row.season || 'default' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="选手阵容" min-width="360">
            <template #default="{ row }">
              <div style="display: flex; flex-wrap: wrap; gap: 4px">
                <el-tag
                  v-for="(d, di) in row.lineup || []"
                  :key="d.player_id + '-' + di"
                  size="small"
                  :class="d.is_win ? 'team-blue' : 'team-red'"
                  effect="plain"
                >
                  {{ d.name || d.display_name || d.player_id }}<span v-if="d.champion_name" class="muted">·{{ d.champion_name }}</span>
                  <span v-if="d.is_mvp" style="color: #ffd166; margin-left: 2px">★</span>
                </el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="平均评分" width="98" align="center">
            <template #default="{ row }">
              <template v-if="avgScore(row) != null">
                <span style="color: var(--gold); font-weight: 700">{{ fmt(avgScore(row), 1) }}</span>
                <span class="grade-tag" :style="{ color: gradeOf(avgScore(row)).color }">
                  {{ gradeOf(avgScore(row)).letter }}
                </span>
              </template>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="132" fixed="right" align="center">
            <template #default="{ row }">
              <el-button size="small" text type="primary" @click="openDetail(row)">详情</el-button>
              <el-button v-if="canManageSeason(row.season)" size="small" text type="danger" @click="remove(row)">删除</el-button>
            </template>
          </el-table-column>
          <template #empty>
            <StatePanel
              v-if="loading"
              type="loading"
              title="正在加载对局…"
              compact
            />
            <StatePanel
              v-else-if="loadError"
              type="error"
              title="对局加载失败"
              :description="loadError"
              action-text="重试"
              compact
              @action="load"
            />
            <StatePanel
              v-else
              type="empty"
              title="还没有对局数据"
              description="先去「对局录入」上传截图吧"
              compact
            />
          </template>
        </el-table>

        <div v-else v-loading="loading" element-loading-text="正在加载对局…" class="mobile-card-list">
          <div v-if="!rows.length">
            <StatePanel
              v-if="loading"
              type="loading"
              title="正在加载对局…"
              compact
            />
            <StatePanel
              v-else-if="loadError"
              type="error"
              title="对局加载失败"
              :description="loadError"
              action-text="重试"
              compact
              @action="load"
            />
            <StatePanel
              v-else
              type="empty"
              title="还没有对局数据"
              description="先去「对局录入」上传截图吧"
              compact
            />
          </div>
          <div v-for="(row, idx) in rows" :key="row.match_id" class="m-match-card" @click="openDetail(row)">
            <div class="m-match-top">
              <span class="m-match-index">#{{ (page - 1) * pageSize + idx + 1 }}</span>
              <b class="m-match-time">{{ row.match_time || '—' }}</b>
              <span class="m-match-score">
                <i class="tag-lose">{{ row.team_red_kills }}</i> : <i class="tag-win">{{ row.team_blue_kills }}</i>
              </span>
            </div>
            <div class="m-match-meta">
              <span>{{ row.duration ? row.duration + ' 分' : '—' }}</span>
              <span>{{ row.season || 'default' }}</span>
              <span v-if="avgScore(row) != null">
                平均 {{ fmt(avgScore(row), 1) }}
                <em class="grade-tag" :style="{ color: gradeOf(avgScore(row)).color }">{{ gradeOf(avgScore(row)).letter }}</em>
              </span>
            </div>
            <div class="m-match-players">
              <span
                v-for="(d, di) in row.lineup || []"
                :key="d.player_id + '-' + di"
                class="m-player-chip"
                :class="d.is_win ? 'win' : 'lose'"
              >
                {{ d.name || d.display_name || d.player_id }}
                <em v-if="d.champion_name">{{ d.champion_name }}</em>
              </span>
            </div>
            <div class="m-match-foot">
              <span class="muted">点击查看详情</span>
              <span style="flex: 1"></span>
              <el-button size="small" text type="primary" @click.stop="openDetail(row)">详情 →</el-button>
            </div>
          </div>
        </div>

        <div class="list-pager">
          <span class="muted">共 {{ total }} 场 · 每页 {{ pageSize }}</span>
          <el-pagination
            v-if="total > pageSize"
            :current-page="page"
            :page-size="pageSize"
            :page-sizes="[20, 50, 100]"
            :total="total"
            :layout="isMobile ? 'prev, pager, next' : 'sizes, prev, pager, next'"
            :pager-count="isMobile ? 5 : 7"
            :small="isMobile"
            background
            @current-change="changePage"
            @size-change="changePageSize"
          />
        </div>
      </div>
    </div>

    <el-drawer v-model="drawer" title="对局详情" :size="isMobile ? '94%' : '62%'">
      <div v-if="detailLoading" class="drawer-loading">
        <el-skeleton :rows="8" animated />
      </div>
      <StatePanel
        v-else-if="detailError"
        type="error"
        title="对局详情加载失败"
        :description="detailError"
        action-text="重试"
        @action="retryDetail"
      />
      <div v-else-if="detail">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px">
          <span class="muted" style="font-size: 12px">识别有误可直接改：英雄、位置、战绩、经济、承伤、插眼、胜负，保存后本局评分与排名自动重算</span>
          <span style="flex: 1"></span>
          <el-button v-if="detail && canManageSeason(detail.match.season)" size="small" type="primary" plain @click="openEdit">编辑对局</el-button>
        </div>
        <div class="kpi-row" style="margin-bottom: 14px">
          <div class="kpi">
            <div class="kpi-label">对局时间</div>
            <div class="kpi-value" style="font-size: 16px">{{ detail.match.match_time }}</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">比赛时长</div>
            <div class="kpi-value" style="font-size: 16px">{{ detail.match.duration }} 分钟</div>
          </div>
          <div class="kpi">
            <div class="kpi-label">比分（败/胜）</div>
            <div class="kpi-value" style="font-size: 16px">
              <span class="tag-lose">{{ detail.match.team_red_kills }}</span> :
              <span class="tag-win">{{ detail.match.team_blue_kills }}</span>
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">赛季</div>
            <div class="kpi-value" style="font-size: 16px">{{ detail.match.season }}</div>
          </div>
        </div>

        <el-table :data="detail.details" size="small" border style="width: 100%">
          <el-table-column label="阵营" width="62">
            <template #default="{ row }">
              <span :class="row.is_win ? 'tag-win' : 'tag-lose'">{{ row.is_win ? '胜' : '负' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="选手" width="140">
            <template #default="{ row }">
              <span style="font-weight: 600">{{ row.name || row.display_name || row.player_id }}</span>
              <span v-if="row.person_name && row.display_name !== row.person_name" class="muted" style="font-size: 11px">
                ({{ row.display_name }})
              </span>
              <span v-if="row.is_mvp || isModelMvp(row)" style="color: #ffd166">★</span>
            </template>
          </el-table-column>
          <el-table-column label="英雄" width="90" prop="champion_name" />
          <el-table-column label="位置" width="60" prop="position" />
          <el-table-column label="KDA" width="86">
            <template #default="{ row }">{{ row.kills }}/{{ row.deaths }}/{{ row.assists }}</template>
          </el-table-column>
          <el-table-column label="金钱" width="76">
            <template #default="{ row }">{{ kNumber(row.gold) }}</template>
          </el-table-column>
          <el-table-column label="伤害" width="76">
            <template #default="{ row }">{{ kNumber(row.damage) }}</template>
          </el-table-column>
          <el-table-column label="承伤" width="76">
            <template #default="{ row }">{{ kNumber(row.damage_taken) }}</template>
          </el-table-column>
          <el-table-column label="伤害占比" width="80">
            <template #default="{ row }">{{ pct(row.damage_ratio) }}</template>
          </el-table-column>
          <el-table-column label="承伤占比" width="80">
            <template #default="{ row }">{{ pct(row.tank_ratio) }}</template>
          </el-table-column>
          <el-table-column label="伤害转化" width="80">
            <template #default="{ row }">{{ fmt(row.damage_conversion, 1) }}</template>
          </el-table-column>
          <el-table-column label="经济兑现" width="80">
            <template #default="{ row }">
              <span :class="row.economy_rate >= 1 ? 'tag-win' : ''">{{ fmt(row.economy_rate, 2) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="分钟伤害" width="84">
            <template #default="{ row }">{{ row.damage_per_min ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="分钟插眼" width="84">
            <template #default="{ row }">{{ fmt(row.ward_per_min, 2) }}</template>
          </el-table-column>
          <el-table-column label="参团" width="66">
            <template #default="{ row }">{{ pct(row.team_participation) }}</template>
          </el-table-column>
          <el-table-column label="死亡占比" width="80">
            <template #default="{ row }">{{ pct(sdRaw(row, 'deathShare')) }}</template>
          </el-table-column>
          <el-table-column label="对位经济差" width="92">
            <template #default="{ row }">{{ diffText(sdRaw(row, 'laneGoldDiff')) }}</template>
          </el-table-column>
          <el-table-column label="对位伤害差" width="92">
            <template #default="{ row }">{{ diffText(sdRaw(row, 'laneDamageDiff')) }}</template>
          </el-table-column>
          <el-table-column label="评分" width="92">
            <template #default="{ row }">
              <span style="color: var(--gold); font-weight: 700">{{ fmt(row.comprehensive_score, 1) }}</span>
              <span class="grade-tag" :style="{ color: gradeOf(row.comprehensive_score).color }">
                {{ gradeOf(row.comprehensive_score).letter }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="标签" min-width="150">
            <template #default="{ row }">
              <el-tag v-for="t in parseTags(row.tags)" :key="t" size="small" effect="plain" style="margin: 1px 3px 1px 0">
                {{ t }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>

        <div class="card" style="margin-top: 16px">
          <div class="card-title">原始截图</div>
          <el-row :gutter="12">
            <el-col :span="12">
              <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">基础数据</div>
              <el-image
                v-if="baseShot && auth.user"
                :src="baseShot"
                fit="contain"
                style="width: 100%; max-height: 240px; border-radius: 8px"
                :preview-src-list="[baseShot]"
                preview-teleported
              >
                <template #placeholder>
                  <div class="img-skeleton" style="height: 180px"></div>
                </template>
                <template #error>
                  <div class="img-fallback">截图加载失败</div>
                </template>
              </el-image>
              <div v-else-if="!auth.user" class="muted">登录后查看截图</div>
              <div v-else class="muted">无</div>
            </el-col>
            <el-col :span="12">
              <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">高阶数据</div>
              <el-image
                v-if="advShot && auth.user"
                :src="advShot"
                fit="contain"
                style="width: 100%; max-height: 240px; border-radius: 8px"
                :preview-src-list="[advShot]"
                preview-teleported
              >
                <template #placeholder>
                  <div class="img-skeleton" style="height: 180px"></div>
                </template>
                <template #error>
                  <div class="img-fallback">截图加载失败</div>
                </template>
              </el-image>
              <div v-else-if="!auth.user" class="muted">登录后查看截图</div>
              <div v-else class="muted">无</div>
            </el-col>
          </el-row>
        </div>
      </div>
    </el-drawer>

    <el-dialog v-model="editOpen" title="编辑对局" width="min(1320px, 96vw)" top="5vh" destroy-on-close>
      <div style="display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 12px">
        <div>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">对局时间</div>
          <el-input v-model="editMeta.match_time" size="small" style="width: 170px" placeholder="2026-11-27 21:24" />
        </div>
        <div>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">时长（分钟）</div>
          <el-input-number v-model="editMeta.duration" :min="1" :max="180" :controls="false" size="small" style="width: 110px" />
        </div>
        <div>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">赛季</div>
          <el-select v-model="editMeta.season" size="small" style="width: 140px" filterable allow-create>
            <el-option v-for="s in seasons" :key="s.name" :label="s.name" :value="s.name" />
          </el-select>
        </div>
        <div style="flex: 1; min-width: 200px">
          <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">备注</div>
          <el-input v-model="editMeta.notes" size="small" placeholder="选填" />
        </div>
      </div>

      <el-table :data="editRows" size="small" border max-height="480">
        <el-table-column label="阵营" width="92">
          <template #default="{ row }">
            <el-select v-model="row.is_win" size="small">
              <el-option label="胜" :value="1" />
              <el-option label="负" :value="0" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="选手 ID" width="152">
          <template #default="{ row }">
            <el-input v-model="row.player_id" size="small" placeholder="选手名" />
          </template>
        </el-table-column>
        <el-table-column label="选手（可选）" width="132">
          <template #default="{ row }">
            <el-select
              v-model="row.person_name"
              size="small"
              filterable
              clearable
              allow-create
              default-first-option
              placeholder="绑定到谁"
              style="width: 100%"
            >
              <el-option v-for="n in personNames" :key="n" :label="n" :value="n" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="英雄" width="150">
          <template #default="{ row }">
            <el-select v-model="row.champion_name" size="small" filterable clearable allow-create placeholder="选择/输入英雄">
              <el-option v-for="c in champions" :key="c.champion_name" :label="c.champion_name" :value="c.champion_name" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="位置" width="100">
          <template #default="{ row }">
            <el-select v-model="row.position" size="small" clearable placeholder="位置">
              <el-option v-for="p in POSITIONS" :key="p" :label="p" :value="p" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="K / D / A" width="182">
          <template #default="{ row }">
            <div style="display: flex; gap: 4px">
              <el-input-number v-model="row.kills" :min="0" :max="99" :controls="false" size="small" style="width: 54px" />
              <el-input-number v-model="row.deaths" :min="0" :max="99" :controls="false" size="small" style="width: 54px" />
              <el-input-number v-model="row.assists" :min="0" :max="99" :controls="false" size="small" style="width: 54px" />
            </div>
          </template>
        </el-table-column>
        <el-table-column label="经济" width="86">
          <template #default="{ row }">
            <el-input-number v-model="row.gold" :min="0" :max="999999" :controls="false" size="small" style="width: 74px" />
          </template>
        </el-table-column>
        <el-table-column label="伤害" width="86">
          <template #default="{ row }">
            <el-input-number v-model="row.damage" :min="0" :max="999999" :controls="false" size="small" style="width: 74px" />
          </template>
        </el-table-column>
        <el-table-column label="承伤" width="86">
          <template #default="{ row }">
            <el-input-number v-model="row.damage_taken" :min="0" :max="999999" :controls="false" size="small" style="width: 74px" />
          </template>
        </el-table-column>
        <el-table-column label="参团%" width="80">
          <template #default="{ row }">
            <el-input-number v-model="row.team_participation" :min="0" :max="100" :controls="false" size="small" style="width: 68px" />
          </template>
        </el-table-column>
        <el-table-column label="插眼" width="76">
          <template #default="{ row }">
            <el-input-number v-model="row.ward_placed" :min="0" :max="99" :controls="false" size="small" style="width: 64px" />
          </template>
        </el-table-column>
        <el-table-column label="MVP" width="62" align="center">
          <template #default="{ row }">
            <el-checkbox :model-value="!!row.is_mvp" @change="(v) => toggleMvp(row, v)" />
          </template>
        </el-table-column>
      </el-table>

      <div class="muted" style="font-size: 11.5px; margin-top: 8px">
        顶部比分会在保存时按两队击杀合计自动同步；只改已有记录，不会新增或删除本局选手。修改选手 ID 会把本局记录移到该 ID 名下（旧 ID 没有其他对局时会自动清理）；选手绑定对该账号的所有对局生效。
      </div>

      <template #footer>
        <el-button size="small" @click="editOpen = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveEdit">保存并重算评分</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
defineOptions({ name: 'MatchesView' })
import { computed, inject, nextTick, onActivated, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, db, POSITIONS, fmt, kNumber, parseTags } from '../api'
import { auth, isAdmin, isSuper, canManageSeason, refreshAuth } from '../auth'
import { gradeOf } from '../scoring'
import { useIsMobile } from '../useMobile'
import StatePanel from '../components/StatePanel.vue'

const emit = defineEmits(['changed'])
const isMobile = useIsMobile()

const rows = ref([])
const pageBodyRef = ref(null)
let savedScrollTop = 0
const loading = ref(false)
const loadError = ref('')
const page = ref(1)
const pageSize = ref(50)
const total = ref(0)
const dataVersion = inject('dataVersion', ref(0))
let lastDataVersion = dataVersion.value
let loadSeq = 0
let loadTimer = null
const seasons = ref([])
const champions = ref([])
const filters = reactive({ keyword: '', season: 'all', position: '', champion: '' })
const drawer = ref(false)
const detail = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
let detailSeq = 0
let detailRow = null
const baseShot = ref(null)
const advShot = ref(null)
const seasonOptionsForEdit = computed(() => (seasons.value || []).filter((s) => canManageSeason(s.name)))

// 百分比展示：缺数据时显示 —，不拼接多余的 %
function pct(v, digits = 1) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—'
  return `${fmt(v, digits)}%`
}

// 单场对局的平均评分（列表摘要直接给 avg_score，详情页再按明细算）
function avgScore(row) {
  const direct = Number(row?.avg_score)
  if (Number.isFinite(direct) && direct > 0) return direct
  const list = (row.details || []).map((d) => Number(d.comprehensive_score)).filter((v) => Number.isFinite(v) && v > 0)
  if (!list.length) return null
  return list.reduce((a, b) => a + b, 0) / list.length
}

// 从 score_detail 里取某项指标的原始值（优化模型 4.0 的派生指标只存在这里）
function sdRaw(row, key) {
  if (!row || !row.score_detail) return null
  try {
    const d = typeof row.score_detail === 'string' ? JSON.parse(row.score_detail) : row.score_detail
    for (const dim of Object.keys(d.dims || {})) {
      for (const it of d.dims[dim].items || []) if (it.key === key) return it.raw
    }
  } catch (e) {
    return null
  }
  return null
}

function isModelMvp(row) {
  if (!row || !row.score_detail) return false
  try {
    const d = typeof row.score_detail === 'string' ? JSON.parse(row.score_detail) : row.score_detail
    return !!d.mvp
  } catch (e) {
    return false
  }
}

// 对位差：正数表示压过对面，单位百分点
function diffText(v) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  return `${n > 0 ? '+' : ''}${fmt(n, 1)}`
}

async function createSeason() {
  try {
    const { value } = await ElMessageBox.prompt('输入新赛季名称，创建后你会自动获得该赛季的管理权限', '新建赛季', {
      inputPlaceholder: '例如：2026 春季赛',
      inputValidator: (v) => (String(v || '').trim() ? true : '赛季名称不能为空')
    })
    const name = String(value).trim()
    const res = await db('addSeason', name)
    if (res?.ok === false) throw new Error(res.error || '创建失败')
    ElMessage.success(`赛季「${name}」已创建`)
    seasons.value = (await db('listSeasons')) || []
    await refreshAuth()
  } catch (e) {
    if (e === 'cancel' || e === 'close') return
    ElMessage.error('创建赛季失败：' + (e?.message || e))
  }
}

async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  lastDataVersion = dataVersion.value
  try {
    const res = await db('listMatches', {
      keyword: filters.keyword || undefined,
      season: filters.season,
      position: filters.position || undefined,
      champion: filters.champion || undefined,
      limit: pageSize.value,
      offset: (page.value - 1) * pageSize.value,
      summaryOnly: true
    })
    if (seq !== loadSeq) return
    total.value = Number(res.total) || 0
    const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > maxPage) {
      page.value = maxPage
      return load()
    }
    rows.value = res.rows || []
  } catch (e) {
    if (seq !== loadSeq) return
    loadError.value = '加载失败：' + String(e.message || e).slice(0, 160)
    rows.value = []
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function scheduleLoad() {
  if (loadTimer) clearTimeout(loadTimer)
  loadTimer = setTimeout(() => {
    loadTimer = null
    page.value = 1
    load()
  }, 280)
}

function changePage(p) {
  if (p === page.value) return
  page.value = p
  load()
}

function changePageSize(size) {
  pageSize.value = size
  page.value = 1
  load()
}

// 滚动时就记录位置：keep-alive 移出 DOM 时 scrollTop 会被浏览器清零，
// 不能等到 onDeactivated 再读，否则只能保存到 0。
function rememberScroll() {
  savedScrollTop = pageBodyRef.value?.scrollTop || 0
}
// keep-alive 页面重新激活时，只有数据版本变化才刷新；滚动位置单独保存恢复
onActivated(async () => {
  await nextTick()
  if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
  if (dataVersion.value !== lastDataVersion) {
    await load()
    await nextTick()
    if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
  }
})

async function openDetail(row) {
  detailRow = row
  detailSeq += 1
  const seq = detailSeq
  detail.value = null
  detailError.value = ''
  detailLoading.value = true
  drawer.value = true
  baseShot.value = null
  advShot.value = null
  try {
    const d = await db('getMatch', row.match_id || row)
    if (seq !== detailSeq) return
    if (!d) {
      detailError.value = '这局数据不存在，可能已被删除'
      return
    }
    detail.value = d
    const [base, adv] = await Promise.all([
      d.match.screenshot_base_path ? api.readImageDataUrl(d.match.screenshot_base_path, { thumb: true, width: 960 }) : Promise.resolve(null),
      d.match.screenshot_advanced_path ? api.readImageDataUrl(d.match.screenshot_advanced_path, { thumb: true, width: 960 }) : Promise.resolve(null)
    ])
    if (seq !== detailSeq) return
    baseShot.value = base
    advShot.value = adv
  } catch (e) {
    if (seq === detailSeq) detailError.value = '加载失败：' + String(e.message || e).slice(0, 160)
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

function retryDetail() {
  if (detailRow) openDetail(detailRow)
}

const editOpen = ref(false)
// 列表里直接改赛季
const editingSeasonId = ref(null)
const seasonDraft = ref('')

function startSeasonEdit(row) {
  if (!isAdmin.value) return
  if (!canManageSeason(row.season)) {
    ElMessage.warning(`没有赛季「${row.season || 'default'}」的管理权限`)
    return
  }
  editingSeasonId.value = row.match_id
  seasonDraft.value = row.season || 'default'
}

async function commitSeason(row) {
  const val = String(seasonDraft.value || '').trim()
  editingSeasonId.value = null
  if (!val || val === row.season) return
  try {
    await db('updateMatchSeason', { matchId: row.match_id, season: val })
    row.season = val
    seasons.value = (await db('listSeasons')) || []
    ElMessage.success(`赛季已改为「${val}」`)
    // 当前正按赛季筛选时，改完可能就不在列表里了，重新拉一次
    if (filters.season !== 'all') await load()
    emit('changed')
  } catch (e) {
    ElMessage.error('修改赛季失败：' + (e?.message || e))
  }
}

const editRows = ref([])
const editMeta = ref({ match_time: '', duration: 0, season: '', notes: '' })
const saving = ref(false)
const personNames = ref([])

async function loadPersonNames() {
  try {
    const persons = await db('listPersons')
    personNames.value = (persons || []).map((p) => p.person_name)
  } catch (e) {
    personNames.value = []
  }
}

function openEdit() {
  if (!detail.value) return
  if (!canManageSeason(detail.value.match.season)) {
    ElMessage.warning('没有该赛季的管理权限')
    return
  }
  loadPersonNames()
  const m = detail.value.match
  editMeta.value = {
    match_time: m.match_time || '',
    duration: m.duration || 0,
    season: m.season || 'default',
    notes: m.notes || ''
  }
  editRows.value = (detail.value.details || []).map((d) => ({
    detail_id: d.detail_id,
    player_id: d.player_id,
    person_name: d.person_name || '',
    champion_name: d.champion_name || '',
    position: d.position || '',
    is_win: d.is_win ? 1 : 0,
    is_mvp: d.is_mvp ? 1 : 0,
    kills: d.kills || 0,
    deaths: d.deaths || 0,
    assists: d.assists || 0,
    gold: d.gold || 0,
    damage: d.damage || 0,
    damage_taken: d.damage_taken ?? 0,
    team_participation: d.team_participation ?? 0,
    ward_placed: d.ward_placed ?? 0
  }))
  editOpen.value = true
}

// 一局只留一个 MVP
function toggleMvp(row, checked) {
  editRows.value.forEach((r) => {
    if (r === row) r.is_mvp = checked ? 1 : 0
    else if (checked) r.is_mvp = 0
  })
}

async function saveEdit() {
  if (!detail.value) return
  const ids = editRows.value.map((r) => String(r.player_id || '').trim())
  if (ids.some((v) => !v)) {
    ElMessage.warning('有选手 ID 为空，请填写')
    return
  }
  const seen = new Set()
  const dup = ids.find((v) => (seen.has(v) ? true : (seen.add(v), false)))
  if (dup) {
    ElMessage.warning(`本局有两名选手使用了相同的选手 ID：${dup}`)
    return
  }
  saving.value = true
  try {
    // 用普通对象（不能直接把 ref 里的 Proxy 丢给 IPC，会报 could not be cloned）
    const payload = {
      matchId: detail.value.match.match_id,
      match: {
        match_time: editMeta.value.match_time,
        duration: Number(editMeta.value.duration) || 0,
        season: editMeta.value.season,
        notes: editMeta.value.notes || ''
      },
      details: editRows.value.map((r) => ({
        detail_id: r.detail_id,
        player_id: String(r.player_id).trim(),
        person_name: String(r.person_name || '').trim(),
        champion_name: r.champion_name || '',
        position: r.position || '',
        is_win: r.is_win ? 1 : 0,
        is_mvp: r.is_mvp ? 1 : 0,
        kills: Number(r.kills) || 0,
        deaths: Number(r.deaths) || 0,
        assists: Number(r.assists) || 0,
        gold: Number(r.gold) || 0,
        damage: Number(r.damage) || 0,
        damage_taken: r.damage_taken === '' ? null : Number(r.damage_taken),
        team_participation: r.team_participation === '' ? null : Number(r.team_participation),
        ward_placed: r.ward_placed === '' ? null : Number(r.ward_placed)
      }))
    }
    const res = await db('saveMatchEdit', payload)
    if (res?.ok) {
      detail.value = res.data
      ElMessage.success('已保存，本局评分与排名已重算')
      editOpen.value = false
      emit('changed')
      await load()
    } else {
      ElMessage.error('保存失败')
    }
  } catch (e) {
    ElMessage.error('保存失败：' + (e?.message || e))
  } finally {
    saving.value = false
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确定删除 ${row.match_time} 这场对局？删除后不可恢复。`, '删除对局', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch (e) {
    return
  }
  await db('deleteMatch', row.match_id)
  ElMessage.success('已删除')
  emit('changed')
  load()
}

async function exportList() {
  const headers = ['对局ID', '对局时间', '时长(分)', '败方击杀', '胜方击杀', '赛季', '平均评分(0-10)', '评级', '选手阵容']
  const data = rows.value.map((r) => [
    r.match_id,
    r.match_time,
    r.duration,
    r.team_red_kills,
    r.team_blue_kills,
    r.season,
    avgScore(r) == null ? '' : avgScore(r).toFixed(1),
    avgScore(r) == null ? '' : gradeOf(avgScore(r)).letter,
    (r.lineup || [])
      .map((d) => `${d.name || d.display_name || d.player_id}${d.champion_name ? '(' + d.champion_name + ')' : ''}`)
      .join(' / ')
  ])
  const res = await api.exportCsv({ filename: `对局列表-${Date.now()}.csv`, headers, rows: data })
  if (res?.ok) ElMessage.success('已导出：' + res.path)
}

onMounted(async () => {
  await Promise.allSettled([
    db('listSeasons').then((v) => {
      seasons.value = v || []
    }),
    db('listChampions').then((v) => {
      champions.value = v || []
    }),
    load()
  ])
})

onUnmounted(() => {
  if (loadTimer) clearTimeout(loadTimer)
  loadSeq += 1
  detailSeq += 1
})
</script>
