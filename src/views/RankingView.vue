<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">综合排行榜</h2>
      <span class="page-desc">按任意指标排序，可按位置与赛季筛选，点击选手查看英雄池</span>
      <el-tag v-if="isOpt" size="small" type="warning" effect="plain">当前：优化模型 4.0 · 关键数据为 9 项指标</el-tag>
      <el-tag v-else size="small" effect="plain">当前：默认模型 3.0 · 关键数据为四维口径</el-tag>
      <span style="flex: 1"></span>
      <el-radio-group v-model="modelId" size="small" @change="changeModel">
        <el-radio-button value="default">3.0 四维</el-radio-button>
        <el-radio-button value="optimized">4.0 九项</el-radio-button>
      </el-radio-group>
    </div>

    <div class="page-body" ref="pageBodyRef" @scroll="rememberScroll">
      <div class="card">
        <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; align-items: center">
          <el-select v-model="metric" size="small" style="width: 176px" @change="scheduleLoad">
            <el-option v-for="m in metricOptions" :key="m.key" :label="m.label" :value="m.key" />
          </el-select>
          <el-radio-group v-model="order" size="small" @change="scheduleLoad">
            <el-radio-button label="desc">从高到低</el-radio-button>
            <el-radio-button label="asc">从低到高</el-radio-button>
          </el-radio-group>
          <el-select v-model="position" size="small" style="width: 120px" clearable placeholder="全部位置" @change="scheduleLoad">
            <el-option v-for="p in POSITIONS" :key="p" :label="p" :value="p" />
          </el-select>
          <el-select v-model="season" size="small" style="width: 130px" @change="scheduleLoad">
            <el-option label="全部赛季" value="all" />
            <el-option v-for="s in seasons" :key="s.name" :label="s.name" :value="s.name" />
          </el-select>
          <el-input-number v-model="minGames" :min="1" :max="50" size="small" style="width: 110px" @change="scheduleLoad" />
          <span class="muted" style="font-size: 12px">最少场次（默认 {{ defaultMinGames }}，避免场次太少的样本占前排）</span>
          <span style="flex: 1"></span>
          <el-button size="small" @click="exportRanking">导出排行榜</el-button>
        </div>

        <el-table
          v-if="!isMobile"
          v-loading="loading"
          element-loading-text="正在计算排行榜…"
          :data="pagedRows"
          size="small"
          border
          style="width: 100%"
          max-height="calc(100vh - 296px)"
          @row-click="showPlayer"
        >
          <el-table-column label="排名" width="64" align="center" fixed="left">
            <template #default="{ $index }">
              <span :class="'rank-' + (rankOffset + $index + 1)">{{ rankOffset + $index + 1 }}</span>
            </template>
          </el-table-column>
          <el-table-column label="选手" min-width="196" fixed="left">
            <template #default="{ row }">
              <div class="player-cell">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                  <span style="font-weight: 600">{{ row.name || row.display_name || row.player_id }}</span>
                  <el-tag v-if="row.person_id" size="small" effect="plain" type="warning">
                    {{ (row.accounts || []).length }} 个账号
                  </el-tag>
                  <span v-else class="muted" style="font-size: 11px">未绑定</span>
                </div>
                <div v-if="(row.accounts || []).length > 1" class="muted account-line">
                  {{ accountText(row) }}
                </div>
              </div>
            </template>
          </el-table-column>
          <el-table-column :label="currentMetric.label" width="190">
            <template #default="{ row }">
              <div class="bar-cell">
                <span class="mono" :style="{ color: 'var(--gold)', fontWeight: 700, minWidth: '52px' }">
                  {{ metricText(row) }}
                </span>
                <div class="bar-track"><div class="bar" :style="{ width: barWidth(row[metric]) }"></div></div>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="评级" width="72" align="center">
            <template #default="{ row }">
              <span class="grade-tag" :style="{ color: gradeOf(row.avg_score).color }">
                {{ gradeOf(row.avg_score).letter }}
              </span>
              <div class="muted" style="font-size: 10.5px">{{ gradeOf(row.avg_score).label }}</div>
            </template>
          </el-table-column>
          <el-table-column label="场次" width="66" align="center">
            <template #default="{ row }">{{ row.games }}</template>
          </el-table-column>
          <el-table-column v-if="hasRankScore" label="排行分" width="92" align="center">
            <template #default="{ row }">
              <span class="mono" style="color: var(--gold); font-weight: 700">{{ fmt(row.rank_score, 2) }}</span>
              <div v-if="row.sample_enough === false" class="muted" style="font-size: 10.5px">样本不足</div>
            </template>
          </el-table-column>
          <el-table-column label="胜场" width="66" align="center">
            <template #default="{ row }">{{ row.wins }}</template>
          </el-table-column>
          <el-table-column label="胜率" width="78" align="center">
            <template #default="{ row }">
              <span :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'">{{ pct(row.win_rate) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="常用英雄" min-width="196">
            <template #default="{ row }">
              <div v-if="row.champions_sparse" class="muted" style="font-size: 11.5px">
                英雄分散（{{ row.champ_count }} 个英雄，均未满 2 场）
              </div>
              <div v-else-if="(row.champions || []).length" style="display: flex; flex-direction: column; gap: 3px">
                <div
                  v-for="c in row.champions.slice(0, 2)"
                  :key="c.champion"
                  style="display: flex; align-items: center; gap: 6px; font-size: 12px"
                >
                  <span style="font-weight: 600">{{ c.champion }}</span>
                  <span class="muted" style="font-size: 11px">{{ c.games }} 场</span>
                  <span :class="c.win_rate >= 50 ? 'tag-win' : 'tag-lose'" class="mono" style="font-size: 11.5px">
                    {{ c.win_rate }}%
                  </span>
                </div>
                <el-tooltip v-if="row.champions.length > 2" placement="top">
                  <template #content>
                    <div v-for="c in row.champions.slice(2)" :key="c.champion">
                      {{ c.champion }} · {{ c.games }} 场 · {{ c.win_rate }}%
                    </div>
                  </template>
                  <span class="muted" style="font-size: 11px; cursor: default">
                    还有 {{ row.champions.length - 2 }} 个英雄
                  </span>
                </el-tooltip>
              </div>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="常用位置" width="150">
            <template #default="{ row }">
              <div v-if="row.main_position">
                <div style="display: flex; align-items: center; gap: 6px">
                  <span class="mono" style="font-weight: 600; font-size: 12.5px">{{ row.main_position }}</span>
                  <span class="muted" style="font-size: 11px">{{ row.main_position_games }} 场 · {{ row.main_position_share }}%</span>
                </div>
                <div v-if="(row.positions || []).length > 1" class="muted" style="font-size: 10.5px; margin-top: 2px">
                  兼 {{ (row.positions || []).slice(1).map((p) => p.position + " " + p.games + "场").join(" / ") }}
                </div>
              </div>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <!-- 默认模型 3.0：按四维口径展示 -->
          <template v-if="!isOpt">
            <el-table-column label="场均KDA" width="86" align="center">
              <template #default="{ row }">{{ fmt(row.avg_kda, 2) }}</template>
            </el-table-column>
            <el-table-column label="击杀/死亡/助攻" width="126" align="center">
              <template #default="{ row }">
                <span class="mono">{{ fmt(row.avg_kills, 1) }}/{{ fmt(row.avg_deaths, 1) }}/{{ fmt(row.avg_assists, 1) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="场均伤害" width="92" align="center">
              <template #default="{ row }">{{ kNumber(row.avg_damage) }}</template>
            </el-table-column>
            <el-table-column label="场均承伤" width="92" align="center">
              <template #default="{ row }">{{ kNumber(row.avg_tank) }}</template>
            </el-table-column>
            <el-table-column label="场均经济" width="92" align="center">
              <template #default="{ row }">{{ kNumber(row.avg_gold) }}</template>
            </el-table-column>
            <el-table-column label="场均参团" width="86" align="center">
              <template #default="{ row }">{{ pct(row.avg_participation) }}</template>
            </el-table-column>
            <el-table-column label="伤转率" width="82" align="center">
              <template #default="{ row }">{{ fmt(row.avg_damage_conversion, 2) }}</template>
            </el-table-column>
            <el-table-column label="承伤差" width="90" align="center">
              <template #default="{ row }">{{ fmt(row.avg_tank_conversion, 2) }}</template>
            </el-table-column>
          </template>
          <!-- 优化模型 4.0：9 项指标里最能说明水平的关键数据 -->
          <template v-else>
            <el-table-column label="伤害占比" width="84" align="center">
              <template #default="{ row }">{{ pct(row.v4_damage_ratio) }}</template>
            </el-table-column>
            <el-table-column label="承伤占比" width="84" align="center">
              <template #default="{ row }">{{ pct(row.v4_tank_ratio) }}</template>
            </el-table-column>
            <el-table-column label="参团率" width="80" align="center">
              <template #default="{ row }">{{ pct(row.v4_participation) }}</template>
            </el-table-column>
            <el-table-column label="标准KDA" width="84" align="center">
              <template #default="{ row }">{{ fmt(row.v4_kda, 2) }}</template>
            </el-table-column>
            <el-table-column label="死亡占比" width="84" align="center">
              <template #default="{ row }">{{ pct(row.avg_death_share) }}</template>
            </el-table-column>
            <el-table-column label="分钟插眼" width="84" align="center">
              <template #default="{ row }">{{ fmt(row.v4_ward_per_min, 2) }}</template>
            </el-table-column>
            <el-table-column label="伤转率" width="80" align="center">
              <template #default="{ row }">{{ fmt(row.v4_damage_conversion, 2) }}</template>
            </el-table-column>
            <el-table-column label="对位经济差" width="94" align="center">
              <template #default="{ row }">
                <span :class="(row.avg_lane_gold_diff || 0) > 0 ? 'tag-win' : 'tag-lose'">{{ diffText(row.avg_lane_gold_diff) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="对位伤害差" width="94" align="center">
              <template #default="{ row }">
                <span :class="(row.avg_lane_damage_diff || 0) > 0 ? 'tag-win' : 'tag-lose'">{{ diffText(row.avg_lane_damage_diff) }}</span>
              </template>
            </el-table-column>
          </template>
          <el-table-column label="标签" min-width="210">
            <template #default="{ row }">
              <div style="display: flex; flex-wrap: wrap; gap: 4px">
                <el-tag
                  v-for="t in playerTags(row)"
                  :key="t"
                  size="small"
                  effect="plain"
                  style="border-color: rgba(255, 209, 102, 0.45); color: #ffd166"
                >
                  {{ t }}
                </el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="MVP" width="62" align="center">
            <template #default="{ row }">
              <span style="color: #ffd166">{{ row.mvp_count || 0 }}</span>
            </template>
          </el-table-column>
          <template #empty>
            <StatePanel v-if="loading" type="loading" title="正在计算排行榜…" compact />
            <StatePanel
              v-else-if="loadError"
              type="error"
              title="排行榜加载失败"
              :description="loadError"
              action-text="重试"
              compact
              @action="load"
            />
            <StatePanel v-else type="empty" title="暂无排行数据" description="录入对局后这里会自动生成排名" compact />
          </template>
        </el-table>

        <div v-else v-loading="loading" element-loading-text="正在计算排行榜…" class="mobile-card-list">
          <div v-if="!rows.length">
            <StatePanel v-if="loading" type="loading" title="正在计算排行榜…" compact />
            <StatePanel
              v-else-if="loadError"
              type="error"
              title="排行榜加载失败"
              :description="loadError"
              action-text="重试"
              compact
              @action="load"
            />
            <StatePanel v-else type="empty" title="暂无排行数据" description="录入对局后这里会自动生成排名" compact />
          </div>
          <div v-for="(row, idx) in pagedRows" :key="row.person_id || row.player_id" class="m-rank-card" @click="showPlayer(row)">
            <div class="m-rank-no">{{ rankOffset + idx + 1 }}</div>
            <div class="m-rank-main">
              <div>
                <span class="m-rank-name">{{ row.name || row.display_name || row.player_id }}</span>
                <span class="m-rank-value">{{ metricText(row) }}</span>
              </div>
              <div class="m-rank-meta">
                <span>{{ row.games || 0 }} 场 · {{ pct(row.win_rate) }}</span>
                <span v-if="row.main_position">{{ row.main_position }}</span>
                <span>评级 {{ gradeOf(row.avg_score).letter }}</span>
              </div>
              <div v-if="(row.champions || []).length" class="m-rank-champs">
                <span v-for="c in row.champions.slice(0, 3)" :key="c.champion" class="m-rank-champ">
                  {{ c.champion }} · {{ c.games }} 场
                </span>
              </div>
            </div>
          </div>
        </div>
        <div class="list-pager">
          <span class="muted">共 {{ rows.length }} 名选手</span>
          <el-pagination
            v-if="rows.length > rankPageSize"
            v-model:current-page="rankPage"
            v-model:page-size="rankPageSize"
            :total="rows.length"
            :page-sizes="[20, 50, 100]"
            :layout="isMobile ? 'prev, pager, next' : 'sizes, prev, pager, next'"
            :pager-count="isMobile ? 5 : 7"
            :small="isMobile"
            background
            @size-change="changeRankPageSize"
          />
        </div>
      </div>
    </div>

    <el-drawer v-model="drawer" :title="focus ? (focus.name || focus.display_name || focus.player_id) + ' · 英雄池' : '选手详情'" :size="isMobile ? '94%' : '52%'">
      <div v-if="playerLoading" class="drawer-loading">
        <el-skeleton :rows="7" animated />
      </div>
      <StatePanel
        v-else-if="playerError"
        type="error"
        title="选手详情加载失败"
        :description="playerError"
        :action-text="focus ? '重试' : ''"
        @action="focus && showPlayer(focus)"
      />
      <div v-else-if="focus && player">
        <div class="kpi-row" style="margin-bottom: 14px">
          <div class="kpi">
            <div class="kpi-label">场次 / 胜率</div>
            <div class="kpi-value" style="font-size: 17px">
              {{ player.summary?.games || 0 }} 场 ·
              <span :class="(player.summary?.win_rate || 0) >= 50 ? 'tag-win' : 'tag-lose'">
                {{ fmt(player.summary?.win_rate, 1) }}%
              </span>
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">场均综合评分</div>
            <div class="kpi-value" style="font-size: 17px">
              {{ fmt(player.summary?.avg_score, 1) }}
              <span class="grade-tag" :style="{ color: gradeOf(player.summary?.avg_score).color }">
                {{ gradeOf(player.summary?.avg_score).letter }}
              </span>
            </div>
            <div v-if="hasRankScore" class="muted" style="font-size: 11px; margin-top: 4px">
              排行分 {{ fmt(rankScoreOf(player.summary), 2) }} · {{ player.summary?.games || 0 }} 局
            </div>
          </div>
          <div class="kpi">
            <div class="kpi-label">MVP 次数</div>
            <div class="kpi-value" style="font-size: 17px">{{ player.summary?.mvp_count || 0 }}</div>
          </div>
        </div>

        <div v-if="isOpt && (player.v4_metrics || []).length" class="drawer-v4">
          <div v-for="m in player.v4_metrics" :key="m.key" class="dv-item">
            <span class="muted">{{ m.label }}</span>
            <b class="mono">{{ v4Value(m.key) }}</b>
          </div>
        </div>

        <el-table :data="player.champions" size="small" border>
          <el-table-column label="英雄" prop="champion_name" min-width="100" />
          <el-table-column label="场次" prop="games" width="60" align="center" />
          <el-table-column label="胜率" width="76" align="center">
            <template #default="{ row }">{{ pct(row.win_rate) }}</template>
          </el-table-column>
          <el-table-column label="场均KDA" width="86" align="center">
            <template #default="{ row }">{{ fmt(row.avg_kda, 2) }}</template>
          </el-table-column>
          <el-table-column label="场均伤害" width="92" align="center">
            <template #default="{ row }">{{ kNumber(row.avg_damage) }}</template>
          </el-table-column>
          <el-table-column label="综合评分" width="88" align="center">
            <template #default="{ row }">{{ fmt(row.avg_score, 1) }}</template>
          </el-table-column>
          <template #empty>
            <StatePanel type="empty" title="还没有英雄使用记录" description="选手有英雄数据后会显示在这里" compact />
          </template>
        </el-table>
        <el-button style="margin-top: 12px" size="small" @click="goPlayer">查看完整选手页 →</el-button>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
defineOptions({ name: 'RankingView' })
import { computed, inject, nextTick, onActivated, onMounted, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api, db, METRICS, POSITIONS, V4_METRICS, fmt, kNumber, metricDef, resolveViewModel, setViewModel, ui } from '../api'
import { gradeOf } from '../scoring'
import { playerTags } from '../playerTags'
import { useIsMobile } from '../useMobile'
import StatePanel from '../components/StatePanel.vue'

const emit = defineEmits(['navigate'])
const isMobile = useIsMobile()

const metric = ref('avg_score')
const order = ref('desc')
const position = ref('')
const season = ref('all')
const minGames = ref(6)
// 管理员设置的默认值，仅用于文案提示；用户在页面上的临时调整不影响它
const defaultMinGames = ref(6)
const rows = ref([])
const pageBodyRef = ref(null)
let savedScrollTop = 0
const loading = ref(false)
const loadError = ref('')
const dataVersion = inject('dataVersion', ref(0))
let lastDataVersion = dataVersion.value
let loadSeq = 0
let loadTimer = null
const seasons = ref([])
const drawer = ref(false)
const focus = ref(null)
const player = ref(null)
const playerLoading = ref(false)
const playerError = ref('')
let playerSeq = 0

const currentMetric = computed(() => metricDef(metric.value))
const hasRankScore = computed(() => rows.value.some((r) => r.rank_score != null))
// 桌面表格列多，分页后只渲染当前页，手机卡片也复用同一页数据
const rankPage = ref(1)
const rankPageSize = ref(20)
const rankOffset = computed(() => (rankPage.value - 1) * rankPageSize.value)
const pagedRows = computed(() => rows.value.slice(rankOffset.value, rankOffset.value + rankPageSize.value))
// 当前视图的评分模型：每个访客自己选，存在 localStorage，互不影响
const modelId = ref('default')
const isOpt = computed(() => modelId.value === 'optimized')
const metricOptions = computed(() => (isOpt.value ? METRICS.concat(V4_METRICS) : METRICS))
function diffText(v) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  return `${n > 0 ? '+' : ''}${fmt(n, 1)}`
}
// 优化模型 4.0 的排行分：(n×均分 + 5×6.5) ÷ (n+5)
function rankScoreOf(summary) {
  if (!summary || summary.avg_score == null) return null
  const n = Number(summary.games) || 0
  return (n * Number(summary.avg_score) + 5 * 6.5) / (n + 5)
}
const maxValue = computed(() => {
  const vals = rows.value.map((r) => Number(r[metric.value]) || 0)
  return Math.max(1, ...vals)
})

function barWidth(v) {
  const pct = Math.max(2, Math.min(100, ((Number(v) || 0) / maxValue.value) * 100))
  return pct + '%'
}

function metricText(row) {
  const v = row[metric.value]
  if (v == null) return '—'
  return `${fmt(v, currentMetric.value.digits)}${currentMetric.value.unit || ''}`
}

function pct(v) {
  return v == null ? '—' : fmt(v, 1) + '%'
}

// 账号列表只展示前两个，多的折成 +N，避免撑破冻结列
function accountText(row) {
  const list = row.accounts || []
  if (list.length <= 2) return list.join(' / ')
  return `${list.slice(0, 2).join(' / ')} +${list.length - 2}`
}

function changeRankPageSize() {
  rankPage.value = 1
}

async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  lastDataVersion = dataVersion.value
  try {
    const data = await db('ranking', {
      metric: metric.value,
      order: order.value,
      position: position.value || undefined,
      season: season.value,
      minGames: minGames.value,
      model: modelId.value
    })
    if (seq !== loadSeq) return
    rows.value = data || []
    const maxPage = Math.max(1, Math.ceil(rows.value.length / rankPageSize.value))
    if (rankPage.value > maxPage) rankPage.value = maxPage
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
    load()
  }, 280)
}

async function changeModel(v) {
  setViewModel(v)
  // 切到 3.0 时，4.0 专有的排序指标要退回综合评分
  if (!metricOptions.value.some((m) => m.key === metric.value)) metric.value = 'avg_score'
  await load()
  if (drawer.value && focus.value) await showPlayer(focus.value)
}

async function showPlayer(row) {
  focus.value = row
  const seq = ++playerSeq
  player.value = null
  playerError.value = ''
  playerLoading.value = true
  drawer.value = true
  try {
    const data = await db(
      'playerDetail',
      row.person_id
        ? { personId: row.person_id, season: season.value, model: modelId.value }
        : { playerId: row.player_id, season: season.value, model: modelId.value }
    )
    if (seq !== playerSeq) return
    player.value = data
  } catch (e) {
    if (seq === playerSeq) playerError.value = '加载失败：' + String(e.message || e).slice(0, 160)
  } finally {
    if (seq === playerSeq) playerLoading.value = false
  }
}

function goPlayer() {
  if (focus.value) ui.focusPlayer = focus.value.person_id ? 'P:' + focus.value.person_id : 'A:' + focus.value.player_id
  emit('navigate', 'players')
}

async function exportRanking() {
  const headers = [
    '排名',
    '选手',
    '账号',
    '场次',
    '胜场',
    '胜率%',
    '场均击杀',
    '场均死亡',
    '场均助攻',
    '场均KDA',
    '场均伤害',
    '场均承伤',
    '场均经济',
    '场均参团率%',
    '场均伤害占比%',
    '场均承伤占比%',
    '场均伤转率',
    '场均承伤差(pt)',
    '平均评分(0-10)',
    '评级',
    'MVP次数',
    '常用英雄',
    '常用英雄胜率%',
    '常用位置（场次）',
    '标签'
  ]
  const data = rows.value.map((r, i) => [
    i + 1,
    r.name || r.display_name || r.player_id,
    (r.accounts || []).join(' / '),
    r.games,
    r.wins,
    r.win_rate,
    r.avg_kills,
    r.avg_deaths,
    r.avg_assists,
    r.avg_kda,
    r.avg_damage,
    r.avg_tank,
    r.avg_gold,
    r.avg_participation,
    r.avg_damage_ratio,
    r.avg_tank_ratio,
    r.avg_damage_conversion,
    r.avg_tank_conversion,
    r.avg_score,
    gradeOf(r.avg_score).letter,
    r.mvp_count,
    (r.champions || []).map((c) => `${c.champion}(${c.games}场)`).join(' / '),
    (r.champions || []).map((c) => `${c.champion} ${c.win_rate}%`).join(' / '),
    (r.positions || []).map((p) => `${p.position}(${p.games}场)`).join(' / '),
    playerTags(r).join('、')
  ])
  const res = await api.exportCsv({ filename: `排行榜-${metric.value}-${Date.now()}.csv`, headers, rows: data })
  if (res?.ok) ElMessage.success('已导出：' + res.path)
}

// 4.0 抽屉里的九项小格
const V4_UNIT = { damageRatio: '%', tankRatio: '%', participation: '%', deathShare: '%' }
const V4_DIGITS = {
  damageRatio: 1, damageConversion: 2, tankRatio: 1, participation: 1, kda: 2,
  deathShare: 1, wardPerMin: 2, laneGoldDiff: 1, laneDamageDiff: 1
}
function v4Value(key) {
  const m = (player.value?.v4_metrics || []).find((x) => x.key === key)
  if (!m || m.value == null) return '—'
  return fmt(m.value, V4_DIGITS[key] != null ? V4_DIGITS[key] : 1) + (V4_UNIT[key] || '')
}

onMounted(async () => {
  seasons.value = await db('listSeasons')
  // 最少场次默认值由管理员在数据管理页设置（settings.ranking_min_games），没设置过为 6
  try {
    const st = await db('getSettings')
    const rmg = Number(st && st.ranking_min_games)
    if (rmg > 0) {
      minGames.value = rmg
      defaultMinGames.value = rmg
    }
  } catch (e) {
    /* 读不到就用 6 */
  }
  // 访客自己选过的模型优先，没选过跟随管理员默认
  modelId.value = await resolveViewModel()
  await load()
})

// 滚动时记录，避免 keep-alive 移出 DOM 时 scrollTop 被清零
function rememberScroll() {
  savedScrollTop = pageBodyRef.value?.scrollTop || 0
}
// keep-alive 页面重新激活时，只有数据版本变化才刷新；同时恢复滚动位置
onActivated(async () => {
  await nextTick()
  if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
  if (dataVersion.value !== lastDataVersion) {
    await load()
    await nextTick()
    if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
  }
})

onUnmounted(() => {
  if (loadTimer) clearTimeout(loadTimer)
  loadSeq += 1
  playerSeq += 1
})
</script>

<style scoped>
.drawer-v4 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.dv-item {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  border: 1px solid var(--line-2);
  border-radius: 8px;
  padding: 6px 9px;
  font-size: 11.5px;
}
.dv-item b {
  color: var(--gold-2);
  font-size: 13px;
}
</style>
