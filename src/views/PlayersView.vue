<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">选手详情</h2>
      <span class="page-desc">两套评分模型各自一版视图：3.0 看四维口径，4.0 看九项指标</span>
      <span style="flex: 1"></span>
      <el-radio-group v-model="modelId" size="small" @change="changeModel">
        <el-radio-button value="default">默认模型 3.0</el-radio-button>
        <el-radio-button value="optimized">优化模型 4.0</el-radio-button>
      </el-radio-group>
    </div>

    <div class="page-body" ref="pageBodyRef" @scroll="rememberScroll">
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
            <div v-loading="listLoading" element-loading-text="正在加载选手…" class="player-list" ref="playerListRef" @scroll="rememberListScroll">
              <el-skeleton v-if="listLoading && !players.length" :rows="6" animated />
              <StatePanel
                v-else-if="listError"
                type="error"
                title="选手列表加载失败"
                :description="listError"
                action-text="重试"
                compact
                @action="initPlayers"
              />
              <template v-else>
                <div
                  v-for="p in filteredPlayers"
                  :key="p.group_key"
                  class="player-item"
                  :class="{ active: current === p.group_key }"
                  @click="select(p, true)"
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
                <StatePanel
                  v-if="!filteredPlayers.length"
                  type="empty"
                  :title="keyword ? '没有匹配的选手' : '暂无选手'"
                  :description="keyword ? '换个关键词试试，或清空搜索' : '录入对局并绑定选手后会出现在这里'"
                  compact
                />
              </template>
            </div>
          </div>
        </el-col>

        <el-col id="player-detail" :span="17" v-loading="detailLoading && !!detail" element-loading-text="正在加载选手详情…">
          <div v-if="!detail" class="card">
            <el-skeleton v-if="detailLoading" :rows="6" animated />
            <StatePanel
              v-else-if="detailError"
              type="error"
              title="选手详情加载失败"
              :description="detailError"
              action-text="重试"
              @action="current && fetchDetail(current)"
            />
            <StatePanel
              v-else
              type="empty"
              title="左侧选择一名选手查看详情"
              description="列表里点选后，这里会展示评分、英雄池与近期对局"
            />
          </div>
          <template v-else>
            <div class="card player-head">
              <div class="ph-main">
                <span class="ph-name">{{ detail.player?.display_name }}</span>
                <el-tag v-if="detail.player?.person_id" size="small" type="warning" effect="plain">已绑定选手</el-tag>
                <span class="view-chip" :class="isOpt ? 'chip-v4' : 'chip-v3'">
                  {{ isOpt ? '4.0 · 九项指标' : '3.0 · 四维口径' }}
                </span>
                <span style="flex: 1"></span>
                <el-select v-model="season" size="small" style="width: 132px" @change="reload">
                  <el-option label="全部赛季" value="all" />
                  <el-option v-for="s in seasons" :key="s.name" :label="s.name" :value="s.name" />
                </el-select>
                <el-button size="small" @click="$emit('navigate', 'persons')">去绑定</el-button>
              </div>
              <div class="ph-accounts">
                <span class="muted" style="font-size: 12px">账号：</span>
                <template v-if="(detail.accounts || []).length">
                  <el-tag v-for="a in detail.accounts" :key="a.player_id" size="small" effect="plain" style="cursor: default">
                    {{ a.display_name }} · {{ a.games }} 场
                  </el-tag>
                </template>
                <span v-else class="muted" style="font-size: 12px">未绑定（按账号独立统计）</span>
              </div>
            </div>

            <!-- ================= 3.0 版式 ================= -->
            <template v-if="!isOpt">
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
                  四维能力
                  <span class="hint">3.0 评分口径：伤害 / 经济 / 作战 / 视野加权，本位置权重</span>
                </div>
                <div class="dim-list">
                  <div v-for="d in detail.dimensions" :key="d.key" class="dim-row">
                    <span class="dim-name">{{ d.label }}</span>
                    <span class="dim-weight">权重 {{ fmt(d.weight, 0) }}</span>
                    <div class="dim-track"><div class="dim-bar" :style="{ width: Math.max(4, Math.min(100, d.score * 10)) + '%' }"></div></div>
                    <span class="dim-score mono">{{ fmt(d.score, 2) }}</span>
                  </div>
                  <div v-if="!detail.dimensions.length" class="empty-tip">暂无分项数据（重新标定或重算后生成）</div>
                </div>
              </div>

              <div class="card">
                <div class="card-title">
                  基础数据
                  <span class="hint">单场均值；金币 / 伤害类为原始值</span>
                </div>
                <el-row :gutter="10">
                  <el-col :span="6" v-for="item in summaryItems" :key="item.label">
                    <div class="data-cell">
                      <div class="muted" style="font-size: 11.5px">{{ item.label }}</div>
                      <div class="mono cell-value">{{ item.value }}</div>
                    </div>
                  </el-col>
                </el-row>
              </div>
            </template>

            <!-- ================= 4.0 版式 ================= -->
            <template v-else>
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
                  <div class="kpi-label">场均综合评分</div>
                  <div class="kpi-value">
                    {{ fmt(detail.summary?.avg_score, 1) }}
                    <span class="grade-tag" :style="{ color: gradeOf(detail.summary?.avg_score).color }">
                      {{ gradeOf(detail.summary?.avg_score).letter }}
                    </span>
                  </div>
                </div>
                <div class="kpi">
                  <div class="kpi-label">排行分</div>
                  <div class="kpi-value">{{ fmt(detail.summary?.rank_score, 2) }}</div>
                  <div v-if="detail.summary?.sample_enough === false" class="mini-warn">样本不足 5 局</div>
                </div>
                <div class="kpi">
                  <div class="kpi-label">MVP 次数</div>
                  <div class="kpi-value">{{ detail.summary?.mvp_count || 0 }}</div>
                </div>
              </div>

              <div class="card">
                <div class="card-title">
                  九项关键指标
                  <span class="hint">
                    原始值 + 同位置分档（{{ detail.v4_thresholds?.__position || '未分路' }}）；S/A/B/C 为该位置标定线
                  </span>
                </div>
                <div class="metric-grid">
                  <div v-for="m in v4Metrics" :key="m.key" class="metric-card">
                    <div class="mc-head">
                      <span class="mc-label">{{ m.label }}</span>
                      <span class="tier" :class="'tier-' + m.tier">{{ m.tier }}</span>
                    </div>
                    <div class="mc-value mono">{{ metricText(m) }}</div>
                    <div class="mc-track"><div class="mc-bar" :style="{ width: m.bar + '%' }"></div></div>
                    <div class="mc-foot">
                      <span>{{ m.samples }} 场有效</span>
                      <span v-if="m.lines">S {{ fmt(m.lines[0], m.digits) }} / C {{ fmt(m.lines[3], m.digits) }}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div class="card">
                <div class="card-title">
                  五维得分
                  <span class="hint">4.0 评分口径：输出 / 承伤 / 作战 / 视野 / 对位</span>
                </div>
                <div class="dim-list">
                  <div v-for="d in detail.dimensions" :key="d.key" class="dim-row">
                    <span class="dim-name">{{ d.label }}</span>
                    <span class="dim-weight">权重 {{ fmt(d.weight, 0) }}</span>
                    <div class="dim-track"><div class="dim-bar bar-v4" :style="{ width: Math.max(4, Math.min(100, d.score * 10)) + '%' }"></div></div>
                    <span class="dim-score mono">{{ fmt(d.score, 2) }}</span>
                  </div>
                  <div v-if="!detail.dimensions.length" class="empty-tip">暂无分项数据</div>
                </div>
              </div>
            </template>

            <!-- ================= 两版共用：位置擅长度 + 位置常用英雄 ================= -->
            <div class="card">
              <div class="card-title">
                位置擅长度
                <span class="hint">右侧为该位置常用英雄及个人胜率（最多 3 个）</span>
              </div>
              <div class="pos-table">
                <div class="pos-tr pos-th">
                  <span>位置</span>
                  <span>场次</span>
                  <span class="pos-share-col">占比</span>
                  <span>胜率</span>
                  <span>均分</span>
                  <span class="pos-champ-col">常用英雄 / 胜率</span>
                </div>
                <div v-for="p in positionRows" :key="p.position" class="pos-tr">
                  <span class="pos-name">{{ p.position }}</span>
                  <span class="mono">{{ p.games || 0 }}</span>
                  <span class="pos-share-col">
                    <span class="share-track"><span class="share-bar" :style="{ width: shareOf(p) + '%' }"></span></span>
                  </span>
                  <span :class="(p.win_rate || 0) >= 50 ? 'tag-win' : p.games ? 'tag-lose' : 'muted'">
                    {{ p.games ? fmt(p.win_rate, 1) + '%' : '—' }}
                  </span>
                  <span class="mono">{{ p.games ? fmt(p.avg_score, 1) : '—' }}</span>
                  <span class="pos-champ-col">
                    <template v-if="(p.champions || []).length">
                      <span v-for="c in p.champions" :key="c.champion" class="champ-chip">
                        <b>{{ c.champion }}</b>
                        <span class="muted">{{ c.games }} 场</span>
                        <span :class="c.win_rate >= 50 ? 'tag-win' : 'tag-lose'">{{ fmt(c.win_rate, 1) }}%</span>
                      </span>
                    </template>
                    <span v-else class="muted">—</span>
                  </span>
                </div>
              </div>
            </div>

            <!-- ================= 两版共用：英雄池（按模型换列） ================= -->
            <div class="card">
              <div class="card-title">
                英雄池
                <span class="hint">{{ isOpt ? '按 4.0 九项口径' : '按使用场次排序' }}</span>
              </div>
              <el-table v-if="!isOpt" :data="detail.champions" size="small" border>
                <el-table-column label="英雄" prop="champion_name" min-width="110" />
                <el-table-column label="场次" prop="games" width="64" align="center" />
                <el-table-column label="胜场" prop="wins" width="64" align="center" />
                <el-table-column label="胜率" width="84" align="center">
                  <template #default="{ row }">
                    <span :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'">{{ fmt(row.win_rate, 1) }}%</span>
                  </template>
                </el-table-column>
                <el-table-column label="场均 K/D/A" width="126" align="center">
                  <template #default="{ row }">
                    <span class="mono">{{ fmt(row.avg_kills, 1) }}/{{ fmt(row.avg_deaths, 1) }}/{{ fmt(row.avg_assists, 1) }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="场均伤害" width="96" align="center">
                  <template #default="{ row }">{{ kNumber(row.avg_damage) }}</template>
                </el-table-column>
                <el-table-column label="伤害占比" width="86" align="center">
                  <template #default="{ row }">{{ fmt(row.avg_damage_ratio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="综合评分" width="92" align="center">
                  <template #default="{ row }">
                    <span style="color: var(--gold)">{{ fmt(row.avg_score, 1) }}</span>
                  </template>
                </el-table-column>
                <template #empty>
                  <StatePanel type="empty" title="还没有英雄使用记录" description="录入对局并选择英雄后会产生统计" compact />
                </template>
              </el-table>

              <el-table v-else :data="detail.champions" size="small" border>
                <el-table-column label="英雄" prop="champion_name" min-width="100" fixed="left" />
                <el-table-column label="场次" prop="games" width="60" align="center" />
                <el-table-column label="胜率" width="78" align="center">
                  <template #default="{ row }">
                    <span :class="row.win_rate >= 50 ? 'tag-win' : 'tag-lose'">{{ fmt(row.win_rate, 1) }}%</span>
                  </template>
                </el-table-column>
                <el-table-column label="伤害占比" width="82" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_damage_ratio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="承伤占比" width="82" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_tank_ratio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="参团率" width="80" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_participation, 1) }}%</template>
                </el-table-column>
                <el-table-column label="标准KDA" width="82" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_kda, 2) }}</template>
                </el-table-column>
                <el-table-column label="死亡占比" width="82" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_death_share, 1) }}%</template>
                </el-table-column>
                <el-table-column label="分钟插眼" width="84" align="center">
                  <template #default="{ row }">{{ fmt(row.v4_ward_per_min, 2) }}</template>
                </el-table-column>
                <el-table-column label="综合评分" width="86" align="center">
                  <template #default="{ row }">
                    <span style="color: var(--gold)">{{ fmt(row.avg_score, 1) }}</span>
                  </template>
                </el-table-column>
                <template #empty>
                  <StatePanel type="empty" title="还没有英雄使用记录" description="录入对局并选择英雄后会产生统计" compact />
                </template>
              </el-table>
            </div>

            <!-- ================= 两版共用：历史对局（按模型换列） ================= -->
            <div class="card">
              <div class="card-title">
                历史对局
                <span class="hint">最近 200 场 · 评分与排名按当前所选模型</span>
              </div>
              <el-table v-if="!isOpt" :data="detail.history" size="small" border max-height="420">
                <el-table-column label="时间" width="140">
                  <template #default="{ row }"><span class="mono">{{ row.match_time }}</span></template>
                </el-table-column>
                <el-table-column label="结果" width="58">
                  <template #default="{ row }">
                    <span :class="row.is_win ? 'tag-win' : 'tag-lose'">{{ row.is_win ? '胜' : '负' }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="英雄" prop="champion_name" width="90" />
                <el-table-column label="位置" prop="position" width="62" />
                <el-table-column label="KDA" width="84">
                  <template #default="{ row }">{{ row.kills }}/{{ row.deaths }}/{{ row.assists }}</template>
                </el-table-column>
                <el-table-column label="伤害" width="74">
                  <template #default="{ row }">{{ kNumber(row.damage) }}</template>
                </el-table-column>
                <el-table-column label="承伤" width="74">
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
                <el-table-column label="本局排名" width="78" align="center">
                  <template #default="{ row }">{{ row.match_rank || '—' }}</template>
                </el-table-column>
                <template #empty>
                  <StatePanel type="empty" title="暂无对局" description="该筛选条件下还没有对局记录" compact />
                </template>
              </el-table>

              <el-table v-else :data="detail.history" size="small" border max-height="420">
                <el-table-column label="时间" width="138" fixed="left">
                  <template #default="{ row }"><span class="mono">{{ row.match_time }}</span></template>
                </el-table-column>
                <el-table-column label="结果" width="58">
                  <template #default="{ row }">
                    <span :class="row.is_win ? 'tag-win' : 'tag-lose'">{{ row.is_win ? '胜' : '负' }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="英雄" prop="champion_name" width="88" />
                <el-table-column label="位置" prop="position" width="60" />
                <el-table-column label="KDA" width="82">
                  <template #default="{ row }">{{ row.kills }}/{{ row.deaths }}/{{ row.assists }}</template>
                </el-table-column>
                <el-table-column label="伤害占比" width="84" align="center">
                  <template #default="{ row }">{{ fmt(row.v4?.damageRatio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="承伤占比" width="84" align="center">
                  <template #default="{ row }">{{ fmt(row.v4?.tankRatio, 1) }}%</template>
                </el-table-column>
                <el-table-column label="参团" width="72" align="center">
                  <template #default="{ row }">{{ fmt(row.v4?.participation, 1) }}%</template>
                </el-table-column>
                <el-table-column label="死亡占比" width="84" align="center">
                  <template #default="{ row }">{{ fmt(row.v4?.deathShare, 1) }}%</template>
                </el-table-column>
                <el-table-column label="分钟插眼" width="84" align="center">
                  <template #default="{ row }">{{ fmt(row.v4?.wardPerMin, 2) }}</template>
                </el-table-column>
                <el-table-column label="对位经济差" width="94" align="center">
                  <template #default="{ row }">
                    <span :class="(row.v4?.laneGoldDiff || 0) > 0 ? 'tag-win' : 'tag-lose'">{{ diffText(row.v4?.laneGoldDiff) }}</span>
                  </template>
                </el-table-column>
                <el-table-column label="评分" width="90">
                  <template #default="{ row }">
                    <span style="color: var(--gold)">{{ fmt(row.comprehensive_score, 1) }}</span>
                    <span class="grade-tag" :style="{ color: gradeOf(row.comprehensive_score).color }">
                      {{ gradeOf(row.comprehensive_score).letter }}
                    </span>
                  </template>
                </el-table-column>
                <el-table-column label="本局排名" width="78" align="center">
                  <template #default="{ row }">{{ row.match_rank || '—' }}</template>
                </el-table-column>
                <template #empty>
                  <StatePanel type="empty" title="暂无对局" description="该筛选条件下还没有对局记录" compact />
                </template>
              </el-table>
            </div>
          </template>
        </el-col>
      </el-row>
    </div>
  </div>
</template>

<script setup>
defineOptions({ name: 'PlayersView' })
import { computed, inject, nextTick, onActivated, onMounted, ref } from 'vue'
import { db, POSITIONS, fmt, kNumber, resolveViewModel, setViewModel, ui } from '../api'
import { gradeOf } from '../scoring'
import { useIsMobile } from '../useMobile'
import StatePanel from '../components/StatePanel.vue'

defineEmits(['navigate'])
const isMobile = useIsMobile()

const players = ref([])
const pageBodyRef = ref(null)
const playerListRef = ref(null)
let savedScrollTop = 0
let savedListScrollTop = 0
const listLoading = ref(false)
const listError = ref('')
const dataVersion = inject('dataVersion', ref(0))
let lastDataVersion = dataVersion.value
const keyword = ref('')
const current = ref('')
const detail = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
const detailCache = new Map()
let detailSeq = 0
const seasons = ref([])
const season = ref('all')
const modelId = ref('default')
const isOpt = computed(() => modelId.value === 'optimized')

const V4_ORDER = [
  { key: 'damageRatio', label: '伤害占比', unit: '%', digits: 1 },
  { key: 'damageConversion', label: '伤转率', unit: '', digits: 2 },
  { key: 'tankRatio', label: '承伤占比', unit: '%', digits: 1 },
  { key: 'participation', label: '参团率', unit: '%', digits: 1 },
  { key: 'kda', label: '标准KDA', unit: '', digits: 2 },
  { key: 'deathShare', label: '死亡占比', unit: '%', digits: 1, reverse: true },
  { key: 'wardPerMin', label: '分钟插眼', unit: '', digits: 2 },
  { key: 'laneGoldDiff', label: '对位经济差', unit: '', digits: 1, signed: true },
  { key: 'laneDamageDiff', label: '对位伤害差', unit: '', digits: 1, signed: true }
]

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

const v4Metrics = computed(() => {
  const arr = detail.value?.v4_metrics || []
  const map = {}
  for (const m of arr) map[m.key] = m
  return V4_ORDER.map((def) => {
    const hit = map[def.key]
    const value = hit ? hit.value : null
    const lines = detail.value?.v4_thresholds?.[def.key] || null
    const item = { ...def, value, lines, samples: hit ? hit.samples : 0 }
    item.tier = tierOf(item)
    item.bar = barOf(item)
    return item
  })
})

const positionRows = computed(() => {
  const list = detail.value?.positions || []
  const used = new Set(list.map((p) => p.position))
  const rows = list.slice()
  for (const p of POSITIONS) if (!used.has(p)) rows.push({ position: p, games: 0, wins: 0, win_rate: null, avg_score: null, champions: [] })
  return rows.sort((a, b) => (b.games || 0) - (a.games || 0) || POSITIONS.indexOf(a.position) - POSITIONS.indexOf(b.position))
})

const totalGames = computed(() => positionRows.value.reduce((s, p) => s + (Number(p.games) || 0), 0))

function shareOf(p) {
  const total = totalGames.value
  return total ? Math.round(((Number(p.games) || 0) / total) * 100) : 0
}

function metricText(m) {
  if (m.value == null) return '—'
  const v = Number(m.value)
  const s = `${m.signed && v > 0 ? '+' : ''}${fmt(v, m.digits)}`
  return (s + (m.unit || '')).trim()
}

function tierOf(m) {
  if (m.value == null || !m.lines) return 'NA'
  const [S, A, B, C] = m.lines.map(Number)
  const v = Number(m.value)
  if (m.reverse) {
    if (v <= S) return 'S'
    if (v <= A) return 'A'
    if (v <= B) return 'B'
    if (v <= C) return 'C'
    return 'D'
  }
  if (v >= S) return 'S'
  if (v >= A) return 'A'
  if (v >= B) return 'B'
  if (v >= C) return 'C'
  return 'D'
}

function barOf(m) {
  if (m.value == null || !m.lines) return 0
  const S = Number(m.lines[0])
  const C = Number(m.lines[3])
  const v = Number(m.value)
  const span = m.reverse ? C - S : S - C
  if (!span) return 50
  const t = m.reverse ? (C - v) / span : (v - C) / span
  return Math.max(4, Math.min(100, Math.round(t * 100)))
}

function diffText(v) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  return `${n > 0 ? '+' : ''}${fmt(n, 1)}`
}

function detailParams(key) {
  return key.startsWith('P:')
    ? { personId: Number(key.slice(2)), season: season.value, model: modelId.value }
    : { playerId: key.replace(/^A:/, ''), season: season.value, model: modelId.value }
}

async function fetchDetail(key) {
  const cacheKey = `${key}|${season.value}|${modelId.value}`
  const cached = detailCache.get(cacheKey)
  // 已看过的选手先秒开缓存，再后台刷新一次，避免重复等待
  if (cached) detail.value = cached
  const seq = ++detailSeq
  detailLoading.value = !cached
  detailError.value = ''
  try {
    const data = await db('playerDetail', detailParams(key))
    detailCache.set(cacheKey, data)
    if (seq === detailSeq) detail.value = data
  } catch (e) {
    if (seq === detailSeq) {
      detailError.value = e?.message || '选手详情加载失败，请稍后重试'
      if (!cached) detail.value = null
    }
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

async function select(row, scrollToDetail = false) {
  current.value = typeof row === 'string' ? row : row.group_key
  await fetchDetail(current.value)
  if (scrollToDetail && isMobile.value) {
    await nextTick()
    document.getElementById('player-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

async function reload() {
  if (!current.value) return
  await fetchDetail(current.value)
}

async function changeModel(v) {
  setViewModel(v)
  await reload()
}

async function refreshAfterChange() {
  const [list, seasonList] = await Promise.all([db('listPlayers'), db('listSeasons')])
  players.value = list || []
  seasons.value = seasonList || []
  if (current.value && !players.value.some((p) => p.group_key === current.value)) current.value = ''
  if (current.value) {
    detailCache.clear()
    await reload()
  }
}

// 滚动时记录，避免 keep-alive 移出 DOM 时 scrollTop 被清零
function rememberScroll() {
  savedScrollTop = pageBodyRef.value?.scrollTop || 0
}
function rememberListScroll() {
  savedListScrollTop = playerListRef.value?.scrollTop || 0
}
// keep-alive 页面重新激活时，只有数据版本变化才刷新；同时恢复滚动位置
onActivated(async () => {
  await nextTick()
  if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
  if (playerListRef.value) playerListRef.value.scrollTop = savedListScrollTop
  if (dataVersion.value === lastDataVersion) return
  lastDataVersion = dataVersion.value
  listLoading.value = true
  try {
    await refreshAfterChange()
    await nextTick()
    if (pageBodyRef.value) pageBodyRef.value.scrollTop = savedScrollTop
    if (playerListRef.value) playerListRef.value.scrollTop = savedListScrollTop
  } finally {
    listLoading.value = false
  }
})

async function initPlayers() {
  lastDataVersion = dataVersion.value
  listLoading.value = true
  listError.value = ''
  try {
    const [model, list, seasonList] = await Promise.all([
      resolveViewModel(),
      db('listPlayers'),
      db('listSeasons')
    ])
    modelId.value = model
    players.value = list || []
    seasons.value = seasonList || []
    const focus = ui.focusPlayer
    ui.focusPlayer = null
    const target =
      focus &&
      players.value.find((p) => p.group_key === focus || p.player_id === focus || 'P:' + p.person_id === focus)
    if (target) await select(target)
    else if (players.value.length) await select(players.value[0])
  } catch (e) {
    listError.value = e?.message || '选手列表加载失败，请稍后重试'
  } finally {
    listLoading.value = false
  }
}

onMounted(initPlayers)
</script>

<style scoped>
.player-list {
  max-height: 620px;
  overflow: auto;
}
@media (max-width: 900px) {
  .player-list {
    max-height: 34vh;
  }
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

.player-head {
  padding: 12px 16px;
}
.ph-main {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.ph-name {
  font-size: 17px;
  font-weight: 600;
  color: var(--gold-2);
}
.ph-accounts {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.view-chip {
  font-size: 10.5px;
  padding: 1px 7px;
  border-radius: 8px;
  border: 1px solid transparent;
}
.chip-v3 {
  color: #8fb6e6;
  border-color: rgba(143, 182, 230, 0.4);
}
.chip-v4 {
  color: #ffd166;
  border-color: rgba(255, 209, 102, 0.45);
}
.mini-warn {
  font-size: 10.5px;
  color: #e5a26b;
  margin-top: 2px;
}

.dim-list {
  padding: 2px 2px 0;
}
.dim-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.dim-name {
  width: 54px;
  font-size: 12.5px;
  color: var(--text-1);
}
.dim-weight {
  width: 52px;
  font-size: 11px;
  color: var(--text-3);
}
.dim-track {
  flex: 1;
  height: 8px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 999px;
  overflow: hidden;
}
.dim-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #8a6a2f, var(--gold-2));
}
.bar-v4 {
  background: linear-gradient(90deg, #a4762f, #ffd166);
}
.dim-score {
  width: 42px;
  text-align: right;
  font-size: 13px;
  color: var(--gold);
}

.data-cell {
  padding: 8px 10px;
  border: 1px solid var(--line-2);
  border-radius: 8px;
  margin-bottom: 8px;
}
.cell-value {
  font-size: 16px;
  color: var(--gold-2);
  margin-top: 2px;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.metric-card {
  border: 1px solid var(--line-2);
  border-radius: 10px;
  padding: 10px 12px;
  background: rgba(200, 170, 110, 0.035);
}
.mc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.mc-label {
  font-size: 12px;
  color: var(--text-2, #a9b0bd);
}
.tier {
  font-size: 10.5px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid transparent;
}
.tier-S {
  color: #ffd166;
  border-color: rgba(255, 209, 102, 0.5);
}
.tier-A {
  color: #8fd6a8;
  border-color: rgba(143, 214, 168, 0.4);
}
.tier-B {
  color: #8fb6e6;
  border-color: rgba(143, 182, 230, 0.4);
}
.tier-C {
  color: #c0a17a;
  border-color: rgba(192, 161, 122, 0.4);
}
.tier-D {
  color: #c97b7b;
  border-color: rgba(201, 123, 123, 0.4);
}
.tier-NA {
  color: var(--text-3);
  border-color: var(--line-2);
}
.mc-value {
  font-size: 19px;
  font-weight: 700;
  color: var(--gold-2);
  margin: 4px 0 6px;
}
.mc-track {
  height: 6px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 999px;
  overflow: hidden;
}
.mc-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6f5525, #ffd166);
}
.mc-foot {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--text-3);
  margin-top: 5px;
}

.pos-table {
  display: flex;
  flex-direction: column;
}
.pos-tr {
  display: grid;
  grid-template-columns: 76px 56px 78px 72px 64px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 7px 4px;
  border-bottom: 1px solid var(--line-2);
  font-size: 12px;
}
.pos-tr:last-child {
  border-bottom: none;
}
.pos-th {
  color: var(--text-3);
  font-size: 11px;
}
.pos-name {
  font-weight: 600;
  color: var(--text-1);
}
.share-track {
  display: block;
  height: 6px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 999px;
  overflow: hidden;
}
.share-bar {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6f5525, var(--gold));
}
.pos-champ-col {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  align-items: center;
}
.champ-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid var(--line-2);
  border-radius: 999px;
  font-size: 11px;
  background: rgba(255, 255, 255, 0.02);
}
.champ-chip b {
  color: var(--text-1);
  font-weight: 600;
}
</style>
