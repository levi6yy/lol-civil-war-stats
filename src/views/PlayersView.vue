<template>
  <div class="main">
    <div class="page-head">
      <h2 class="page-title">选手详情</h2>
      <span class="page-desc">个人数据总览、英雄池统计、位置擅长度与历史对局</span>
    </div>

    <div class="page-body">
      <el-row :gutter="14">
        <el-col :span="7">
          <div class="card" style="height: 100%">
            <div class="card-title">
              选手列表
              <span class="hint">{{ players.length }} 人</span>
            </div>
            <el-input v-model="keyword" size="small" placeholder="搜索选手或账号" clearable style="margin-bottom: 10px">
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <div class="player-list">
              <div
                v-for="p in filteredPlayers"
                :key="p.group_key"
                class="player-item"
                :class="{ active: current === p.group_key }"
                @click="select(p)"
              >
                <div class="pi-name">
                  {{ p.name }}
                  <span v-if="!(p.accounts || []).length" class="pi-badge">未绑定</span>
                  <span v-else-if="p.accounts.length > 1" class="pi-badge">{{ p.accounts.length }} 账号</span>
                </div>
                <div class="pi-sub">
                  {{ p.games || 0 }} 场 · 胜率 {{ p.games ? fmt((p.wins / p.games) * 100, 1) : '—' }}%<template
                    v-if="(p.accounts || []).length > 1"
                  >
                    · {{ p.accounts.join(' / ') }}</template
                  >
                </div>
              </div>
              <div v-if="!filteredPlayers.length" class="empty-tip">暂无选手</div>
            </div>
          </div>
        </el-col>

        <el-col :span="17">
          <div v-if="!detail" class="card">
            <div class="empty-tip">左侧选择一名选手查看详情</div>
          </div>
          <template v-else>
            <div class="card" style="padding: 12px 16px">
              <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
                <span style="font-size: 16px; font-weight: 600">{{ detail.player?.display_name }}</span>
                <el-tag v-if="detail.player?.person_id" size="small" type="warning" effect="plain">已绑定选手</el-tag>
                <span class="muted" style="font-size: 12px">账号：</span>
                <template v-if="(detail.accounts || []).length">
                  <el-tag
                    v-for="a in detail.accounts"
                    :key="a.player_id"
                    size="small"
                    effect="plain"
                    style="cursor: default"
                  >
                    {{ a.display_name }} · {{ a.games }} 场
                  </el-tag>
                </template>
                <span v-else class="muted" style="font-size: 12px">未绑定（按账号独立统计）</span>
                <span style="flex: 1"></span>
                <el-button size="small" @click="$emit('navigate', 'persons')">去绑定</el-button>
              </div>
            </div>
            <div class="kpi-row">
              <div class="kpi">
                <div class="kpi-label">总场次</div>
                <div class="kpi-value">{{ detail.summary?.games || 0 }}</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">胜率</div>
                <div class="kpi-value" :class="(detail.summary?.win_rate || 0) >= 50 ? 'tag-win' : 'tag-lose'">
                  {{ fmt(detail.summary?.win_rate, 1) }}%
                </div>
              </div>
              <div class="kpi">
                <div class="kpi-label">场均 KDA</div>
                <div class="kpi-value">{{ fmt(detail.summary?.avg_kda, 2) }}</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">场均综合评分</div>
                <div class="kpi-value">
                  {{ fmt(detail.summary?.avg_score, 1) }}
                  <span class="grade-tag" :style="{ color: gradeOf(detail.summary?.avg_score).color }">
                    {{ gradeOf(detail.summary?.avg_score).letter }}
                  </span>
                </div>
              </div>
              <div class="kpi">
                <div class="kpi-label">MVP 次数</div>
                <div class="kpi-value">{{ detail.summary?.mvp_count || 0 }}</div>
              </div>
            </div>

            <div class="card">
              <div class="card-title">
                数据概览
                <span class="hint">单位：金币/伤害类为单场均值</span>
                <span style="flex: 1"></span>
                <el-select v-model="season" size="small" style="width: 130px" @change="reload">
                  <el-option label="全部赛季" value="all" />
                  <el-option v-for="s in seasons" :key="s.name" :label="s.name" :value="s.name" />
                </el-select>
              </div>
              <el-row :gutter="10">
                <el-col :span="6" v-for="item in summaryItems" :key="item.label">
                  <div style="padding: 8px 10px; border: 1px solid var(--line-2); border-radius: 8px; margin-bottom: 8px">
                    <div class="muted" style="font-size: 11.5px">{{ item.label }}</div>
                    <div class="mono" style="font-size: 16px; color: var(--gold-2); margin-top: 2px">{{ item.value }}</div>
                  </div>
                </el-col>
              </el-row>
            </div>

            <div class="card">
              <div class="card-title">英雄池<span class="hint">按使用场次排序</span></div>
              <el-table :data="detail.champions" size="small" border>
                <el-table-column label="英雄" prop="champion_name" min-width="110" />
                <el-table-column label="场次" prop="games" width="70" align="center" />
                <el-table-column label="胜场" prop="wins" width="70" align="center" />
                <el-table-column label="胜率" width="90" align="center">
                  <template #default="{ row }">
                    <span :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'">{{ fmt(row.win_rate, 1) }}%</span>
                  </template>
                </el-table-column>
                <el-table-column label="场均 K/D/A" width="130" align="center">
                  <template #default="{ row }">
                    <span class="mono">{{ fmt(row.avg_kills, 1) }}/{{ fmt(row.avg_deaths, 1) }}/{{ fmt(row.avg_assists, 1) }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="场均伤害" width="100" align="center">
                  <template #default="{ row }">{{ kNumber(row.avg_damage) }}</template>
                </el-table-column>
                <el-table-column label="伤害占比" width="90" align="center">
                  <template #default="{ row }">{{ fmt(row.avg_damage_ratio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="综合评分" width="96" align="center">
                  <template #default="{ row }">
                    <span style="color: var(--gold)">{{ fmt(row.avg_score, 1) }}</span>
                  </template>
                </el-table-column>
                <template #empty><div class="empty-tip">还没有英雄使用记录（录入时选择英雄后会产生）</div></template>
              </el-table>
            </div>

            <div class="card">
              <div class="card-title">位置擅长度</div>
              <div class="pos-grid">
                <div v-for="p in POSITIONS" :key="p" class="pos-cell">
                  <div class="muted" style="font-size: 12px">{{ p }}</div>
                  <div class="mono" style="font-size: 15px; margin-top: 4px">{{ posOf(p).games || 0 }} 场</div>
                  <div style="font-size: 12px" :class="(posOf(p).win_rate || 0) >= 50 ? 'tag-win' : 'tag-lose'">
                    {{ posOf(p).games ? fmt(posOf(p).win_rate, 1) + '%' : '—' }}
                  </div>
                </div>
              </div>
            </div>

            <div class="card">
              <div class="card-title">历史对局<span class="hint">最近 200 场</span></div>
              <el-table :data="detail.history" size="small" border max-height="420">
                <el-table-column label="时间" width="140">
                  <template #default="{ row }"><span class="mono">{{ row.match_time }}</span></template>
                </el-table-column>
                <el-table-column label="结果" width="60">
                  <template #default="{ row }">
                    <span :class="row.is_win ? 'tag-win' : 'tag-lose'">{{ row.is_win ? '胜' : '负' }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="英雄" prop="champion_name" width="90" />
                <el-table-column label="位置" prop="position" width="62" />
                <el-table-column label="KDA" width="86">
                  <template #default="{ row }">{{ row.kills }}/{{ row.deaths }}/{{ row.assists }}</template>
                </el-table-column>
                <el-table-column label="伤害" width="76">
                  <template #default="{ row }">{{ kNumber(row.damage) }}</template>
                </el-table-column>
                <el-table-column label="承伤" width="76">
                  <template #default="{ row }">{{ kNumber(row.damage_taken) }}</template>
                </el-table-column>
                <el-table-column label="参团" width="70">
                  <template #default="{ row }">{{ fmt(row.team_participation, 1) }}%</template>
                </el-table-column>
                <el-table-column label="评分" width="92">
                  <template #default="{ row }">
                    <span style="color: var(--gold)">{{ fmt(row.comprehensive_score, 1) }}</span>
                    <span class="grade-tag" :style="{ color: gradeOf(row.comprehensive_score).color }">
                      {{ gradeOf(row.comprehensive_score).letter }}
                    </span>
                  </template>
                </el-table-column>
                <el-table-column label="本局排名" width="80" align="center">
                  <template #default="{ row }">{{ row.match_rank || '—' }}</template>
                </el-table-column>
                <template #empty><div class="empty-tip">暂无对局</div></template>
              </el-table>
            </div>
          </template>
        </el-col>
      </el-row>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { db, POSITIONS, fmt, kNumber, ui } from '../api'
import { gradeOf } from '../scoring'

const players = ref([])
const keyword = ref('')
const current = ref('')
const detail = ref(null)
const seasons = ref([])
const season = ref('all')

const filteredPlayers = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return players.value
  return players.value.filter((p) =>
    [p.name, p.display_name, p.player_id, ...(p.accounts || [])]
      .filter(Boolean)
      .some((s) => String(s).toLowerCase().includes(k))
  )
})

const summaryItems = computed(() => {
  const s = detail.value?.summary || {}
  return [
    { label: '场均击杀', value: fmt(s.avg_kills, 1) },
    { label: '场均死亡', value: fmt(s.avg_deaths, 1) },
    { label: '场均助攻', value: fmt(s.avg_assists, 1) },
    { label: '场均经济', value: kNumber(s.avg_gold) },
    { label: '场均伤害', value: kNumber(s.avg_damage) },
    { label: '场均承伤', value: kNumber(s.avg_tank) },
    { label: '伤害占比', value: fmt(s.avg_damage_ratio, 1) + '%' },
    { label: '承伤占比', value: fmt(s.avg_tank_ratio, 1) + '%' },
    { label: '伤害转化率', value: fmt(s.avg_damage_conversion, 2) + ' 倍' },
    { label: '承伤差', value: fmt(s.avg_tank_conversion, 2) + ' pt' },
    { label: '场均参团率', value: fmt(s.avg_participation, 1) + '%' },
    { label: '场均插眼', value: fmt(s.avg_ward, 1) }
  ]
})

function posOf(p) {
  return (detail.value?.positions || []).find((x) => x.position === p) || {}
}

async function select(row) {
  const key = typeof row === 'string' ? row : row.group_key
  current.value = key
  const params = key.startsWith('P:')
    ? { personId: Number(key.slice(2)), season: season.value }
    : { playerId: key.replace(/^A:/, ''), season: season.value }
  detail.value = await db('playerDetail', params)
}

async function reload() {
  if (!current.value) return
  const params = current.value.startsWith('P:')
    ? { personId: Number(current.value.slice(2)), season: season.value }
    : { playerId: current.value.replace(/^A:/, ''), season: season.value }
  detail.value = await db('playerDetail', params)
}

onMounted(async () => {
  players.value = await db('listPlayers')
  seasons.value = await db('listSeasons')
  const focus = ui.focusPlayer
  ui.focusPlayer = null
  const target =
    focus &&
    players.value.find((p) => p.group_key === focus || p.player_id === focus || 'P:' + p.person_id === focus)
  if (target) select(target)
  else if (players.value.length) select(players.value[0])
})
</script>

<style scoped>
.player-list {
  max-height: 620px;
  overflow: auto;
}
.player-item {
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid transparent;
}
.player-item:hover {
  background: rgba(200, 170, 110, 0.06);
}
.player-item.active {
  background: rgba(200, 170, 110, 0.12);
  border-color: rgba(200, 170, 110, 0.4);
}
.pi-name {
  font-size: 13px;
  color: var(--text-1);
}
.pi-badge {
  margin-left: 6px;
  font-size: 10.5px;
  color: var(--gold);
  border: 1px solid rgba(200, 170, 110, 0.4);
  border-radius: 8px;
  padding: 0 5px;
}
.pi-sub {
  font-size: 11px;
  color: var(--text-3);
  margin-top: 2px;
}
.pos-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}
.pos-cell {
  padding: 10px;
  border: 1px solid var(--line-2);
  border-radius: 8px;
  text-align: center;
}
</style>

