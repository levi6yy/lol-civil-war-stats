<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">数据管理</h2>
      <span class="page-desc">CSV 导出、数据备份与恢复、赛季管理、英雄字典与评分权重</span>
    </div>

    <div class="page-body">
      <el-row :gutter="14">
        <el-col :span="12">
          <div class="card">
            <div class="card-title">数据概览</div>
            <div class="kpi-row kpi-2col">
              <div class="kpi">
                <div class="kpi-label">对局总数</div>
                <div class="kpi-value">{{ overview.matches?.c || 0 }}</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">选手总数</div>
                <div class="kpi-value">{{ overview.players?.c || 0 }}</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">选手场次记录</div>
                <div class="kpi-value">{{ overview.details?.c || 0 }}</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">数据库大小</div>
                <div class="kpi-value">{{ (dbInfo.size / 1024 / 1024).toFixed(2) }} MB</div>
              </div>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 10px; word-break: break-all">
              时间范围：{{ overview.matches?.first || '—' }} ～ {{ overview.matches?.last || '—' }}
            </div>
            <div style="margin-top: 10px">
              <el-button v-if="isAdmin && !isWeb" size="small" @click="openDataDir">打开数据目录</el-button>
            </div>
          </div>

          <div v-if="isAdmin" class="card">
            <div class="card-title">CSV 导出</div>
            <div style="display: flex; flex-direction: column; gap: 10px">
              <el-button @click="exportDetails">导出对局明细（每行一名选手）</el-button>
              <el-button @click="exportRanking">导出选手排行榜（含进阶指标）</el-button>
              <el-button @click="exportMatches">导出对局清单</el-button>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 10px">
              导出文件为 UTF-8 BOM 编码，Excel 直接双击可正常显示中文
            </div>
          </div>

          <div v-if="isAdmin" class="card">
            <div class="card-title">
              数据体检
              <span class="hint">查经济、伤转率这类明显不合常理的格子</span>
            </div>
            <div style="display: flex; gap: 10px; align-items: center">
              <el-button size="small" :loading="auditing" @click="runAudit">运行体检</el-button>
              <span class="muted" style="font-size: 11.5px" v-if="auditDone">
                {{ auditRows.length ? `发现 ${auditRows.length} 处可疑数据` : '没发现问题' }}
              </span>
            </div>
            <el-table v-if="auditRows.length" :data="auditRows" size="small" border style="margin-top: 10px" max-height="260">
              <el-table-column label="对局时间" prop="match_time" width="140" />
              <el-table-column label="赛季" prop="season" width="80" />
              <el-table-column label="选手" prop="name" width="110" />
              <el-table-column label="英雄" prop="champion_name" width="90" />
              <el-table-column label="经济" width="80" align="center">
                <template #default="{ row }">
                  <span :class="row.gold < 2000 || row.gold > 60000 ? 'tag-lose' : ''">{{ row.gold }}</span>
                </template>
              </el-table-column>
              <el-table-column label="伤转率" width="80" align="center">
                <template #default="{ row }">{{ fmt(row.damage_conversion, 2) }}</template>
              </el-table-column>
              <el-table-column label="问题" min-width="150">
                <template #default="{ row }">
                  <el-tag v-for="t in row.issues" :key="t" size="small" type="danger" effect="plain" style="margin-right: 4px">
                    {{ t }}
                  </el-tag>
                </template>
              </el-table-column>
            </el-table>
            <div class="muted" style="font-size: 11.5px; margin-top: 10px">
              修正方式：对局列表 → 找到该局 → 详情 → 编辑对局，把经济改对保存，评分会自动重算
            </div>
          </div>

          <div v-if="isSuper" class="card">
            <div class="card-title">完整备份与恢复 <span class="hint">仅总管理员</span></div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap">
              <el-button type="primary" @click="backup">下载完整备份（tar.gz）</el-button>
              <el-button type="danger" plain @click="restore">从完整备份恢复</el-button>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 10px; line-height: 1.7">
              完整备份包含：对局数据库、管理员账号与密码哈希、会话密钥、上传的截图、历史截图和赛季信息。<br />
              恢复会覆盖以上全部内容，并在恢复前自动生成一份当前完整备份；备份内含密码哈希和会话密钥，请妥善保管，不要上传到公开仓库。
            </div>
          </div>
        </el-col>

        <el-col :span="12">
          <div v-if="canUseModel" class="card">
            <div class="card-title">
              默认展示模型
              <span class="hint">新访客进来先看这套；访客也能在排行榜 / 选手详情自行切换</span>
            </div>
            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
              <el-select v-model="modelPick" size="small" style="width: 224px">
                <el-option
                  v-for="m in scoreInfo.models || []"
                  :key="m.id"
                  :label="m.label + ' · ' + m.version"
                  :value="m.id"
                />
              </el-select>
              <el-button
                size="small"
                type="primary"
                :loading="modelSaving"
                :disabled="modelPick === (scoreInfo.model || {}).id"
                @click="applyModel"
              >
                切换并重算
              </el-button>
              <span class="muted" style="font-size: 11.5px">
                当前：{{ (scoreInfo.model || {}).label }} · {{ (scoreInfo.model || {}).version }}
              </span>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 8px">
              {{ (scoreInfo.model || {}).desc }}。两套模型现在同时存在库里，切换只改「新访客默认看哪套」，不会覆盖另一套分数；
              访客在页面上选过的模型会记在自己浏览器里，互不影响。
            </div>
            <div v-if="isOptimized" class="muted" style="font-size: 11.5px; margin-top: 4px">
              优化模型 4.0 的五维权重按位置固定（细则第七节），「评分 3.0 权重」面板只在默认模型下显示；想调四维权重请先切回默认模型。
            </div>
          </div>

          <div v-if="isAdmin" class="card">
            <div class="card-title">
              排行榜设置
              <span class="hint">控制排行榜默认显示的最少场次</span>
            </div>
            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
              <el-input-number v-model="rankMinGames" :min="1" :max="50" size="small" style="width: 120px" />
              <span class="muted" style="font-size: 12px">场</span>
              <el-button size="small" type="primary" :loading="rankMinSaving" @click="saveRankMinGames">保存</el-button>
              <span class="muted" style="font-size: 11.5px">
                打开「综合排行榜」时用这个值过滤，低于该场次的选手不进榜（当前 {{ rankMinSaved }} 场）
              </span>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 8px">
              榜单页顶部仍可临时调整，只影响当次查看；这里保存的是所有人打开时看到的默认值。
            </div>
          </div>

          <div class="card">
            <div class="card-title">
              评分 {{ (scoreInfo.model || {}).label }} · {{ (scoreInfo.model || {}).version }}
              <span class="hint">五位置最高与最低相差 {{ posGap }} 分，评分表示「本位置内有多强」</span>
            </div>
            <div class="calib-grid">
              <div v-for="row in scoreInfo.byPos || []" :key="row.position" class="calib-cell">
                <div class="calib-pos">{{ row.position }}</div>
                <div class="calib-score mono">{{ fmt(row.avg_score, 2) }}</div>
                <div class="calib-sub">
                  {{ row.games }} 场 · σ {{ fmt((scoreInfo.sd || {})[row.position], 2) }}
                </div>
              </div>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 8px">
              {{ (scoreInfo.model || {}).id === 'optimized'
                ? '标定方式：每项阈值直接取本库同位置分位点（P82 / P60 / P40 / P18），按 n÷(n+20) 与默认线混合；对位线强制对称。目标均分 6.5、标准差 1.5，胜负系数默认 ±4%，不保留位置差。'
                : '标定方式：五档线以文档标准为骨架，按本库同位置分布温和平移（文档线本来就对得上的指标不动），再把每个位置的原始分对齐到该位置的目标分（基准 ' + (scoreInfo.target || 7.35) + '，按旧版保留 ' + Math.round((scoreInfo.pos_keep ?? 0.3) * 100) + '% 的位置差距，可在下方「评分调参」里改）；只压不放，单场高分不会被放大。' }}
              新增对局多了以后重新标定一次即可。
            </div>
            <div v-if="selfcheckRows.length" style="margin-top: 10px">
              <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">
                标定自检：每格为「S 档 / D 档」占比，正常 15%~25%，任一项超过 35% 标红
              </div>
              <el-table :data="selfcheckRows" size="small" border>
                <el-table-column prop="position" label="位置" width="70" />
                <el-table-column v-for="m in selfcheckMetrics" :key="m.key" :label="m.label" min-width="94">
                  <template #default="{ row }">
                    <span :style="{ color: row[m.key] && row[m.key].warn ? '#ff6b6b' : 'inherit' }">
                      {{ row[m.key] ? row[m.key].sPct + ' / ' + row[m.key].dPct : '—' }}
                    </span>
                  </template>
                </el-table-column>
              </el-table>
            </div>
            <div style="display: flex; gap: 10px; align-items: center; margin-top: 10px">
              <el-button v-if="isAdmin" size="small" type="primary" plain :loading="recalibrating" @click="recalibrate">
                重新标定并重算
              </el-button>
              <span class="muted" style="font-size: 11.5px">
                {{ scoreInfo.calib_built_at ? '上次标定 ' + String(scoreInfo.calib_built_at).replace('T', ' ').slice(0, 19) : '尚未标定' }}
              </span>
              <span v-if="scoreInfo.calibrated === false" style="font-size: 11.5px; color: #ffd166">
                数据量还不足（每位置需 ≥10 场），暂按文档阈值计分
              </span>
              <span v-else-if="scoreInfo.drift >= 20" style="font-size: 11.5px; color: #ffd166">
                距上次标定新增 {{ scoreInfo.drift }} 条明细，建议重新标定
              </span>
            </div>
          </div>

          <div v-if="isAdmin" class="card">
            <div class="card-title">
              评分调参
              <span class="hint">位置差距与胜负系数都能在这里改，点应用后整库重算</span>
            </div>
            <div class="weight-row" v-if="!isOptimized">
              <span style="width: 96px; font-size: 12.5px">位置差距保留</span>
              <el-slider v-model="tuning.posKeep" :min="0" :max="100" :step="5" style="flex: 1" />
              <span class="mono" style="width: 54px; text-align: right">{{ tuning.posKeep }}%</span>
            </div>
            <div class="muted" v-if="!isOptimized" style="font-size: 11.5px; margin: 0 0 10px">
              0%＝五个位置均分完全拉平（只在位置内比高低）；100%＝完整保留旧版差距（辅助偏高、打野偏低）。
              当前五位置最高与最低相差 <span class="mono">{{ posGap }}</span> 分。
            </div>
            <div class="weight-row">
              <span style="width: 96px; font-size: 12.5px">胜负系数</span>
              <el-slider v-model="tuning.winMod" :min="0" :max="15" :step="1" style="flex: 1" />
              <span class="mono" style="width: 54px; text-align: right">±{{ tuning.winMod }}%</span>
            </div>
            <div class="muted" style="font-size: 11.5px; margin: 0 0 10px">
              赢的局原始分 ×{{ (1 + tuning.winMod / 100).toFixed(2) }}，输的局 ×{{ (1 - tuning.winMod / 100).toFixed(2) }}；0% 等于完全不看胜负。
            </div>
            <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap">
              <el-button size="small" type="primary" :loading="tuningSaving" @click="applyTuning">
                应用并重算
              </el-button>
              <el-button size="small" plain @click="resetTuning">恢复默认（{{ isOptimized ? '±4%' : '30% / ±8%' }}）</el-button>
              <span class="muted" style="font-size: 11.5px">
                生效中：<template v-if="!isOptimized">保留 {{ Math.round((scoreInfo.pos_keep ?? 0.3) * 100) }}% · </template>±{{ Math.round((scoreInfo.win_delta ?? 0.08) * 100) }}%
              </span>
            </div>
          </div>

          <div v-if="isAdmin && !isOptimized" class="card">
            <div class="card-title">
              评分 3.0 权重
              <span class="hint">四维总权重 + 维度内子权重，保存后按位置重算全部对局</span>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">
              承伤改用「承伤占比 − 经济占比」的差值口径，视野线只留分钟插眼；阈值默认走本库分布温和校正，
              中单/ADC/上单的四维权重与旧版一致，只有辅助、打野的视野权重下调
            </div>
            <el-radio-group v-model="scoreScale" size="small" style="margin-bottom: 8px">
              <el-radio-button v-for="s in SCORE_SCALES" :key="s.value" :label="s.value">{{ s.label }}</el-radio-button>
            </el-radio-group>
            <el-tabs v-model="activePos" size="small">
              <el-tab-pane v-for="t in posList" :key="t.key" :label="t.key" :name="t.key">
                <div v-for="d in t.dims" :key="d.key" class="weight-row">
                  <span style="width: 62px">{{ d.label }}</span>
                  <el-slider v-model="d.value" :min="0" :max="70" :step="1" style="flex: 1" />
                  <span class="mono" style="width: 46px; text-align: right">{{ d.value }}%</span>
                </div>
                <div class="muted" style="font-size: 11.5px; margin: 2px 0 6px">
                  四维合计 {{ dimSum(t) }}% · 保存后按比例归一化，不必凑满 100%
                </div>
                <div v-for="g in t.groups" :key="g.dim" style="margin-bottom: 4px">
                  <div class="muted" style="font-size: 11.5px; margin: 6px 0 2px">{{ g.label }} · 子权重</div>
                  <div v-for="row in g.rows" :key="row.key" class="weight-row">
                    <span style="width: 92px">{{ row.label }}</span>
                    <el-slider v-model="row.value" :min="0" :max="100" :step="1" style="flex: 1" />
                    <span class="mono" style="width: 46px; text-align: right">{{ row.value }}%</span>
                  </div>
                </div>
              </el-tab-pane>
            </el-tabs>
            <div style="display: flex; gap: 10px; align-items: center; margin-top: 10px">
              <el-button size="small" type="primary" @click="saveWeights">保存并重算全部对局</el-button>
              <el-button size="small" @click="resetWeights">恢复默认</el-button>
            </div>
            <div class="muted" style="font-size: 11.5px; margin-top: 8px">
              总分 = 四维加权（0~10）× 胜负修正（胜 +5% / 负 -5%）× 时长修正（&lt;25 分 -5% / &gt;40 分 +5%）× 位置校准系数；
              坦克、刺客英雄还会按定位调整承伤与输出子权重。评级：S ≥8.5 / A ≥7.0 / B ≥5.0 / C ≥3.0 / D。
            </div>
          </div>

          <div v-if="isAdmin" class="card">
            <div class="card-title">
              赛季管理
              <span class="hint">用于把对局分到不同赛季统计</span>
            </div>
            <div style="display: flex; gap: 8px; margin-bottom: 10px">
              <el-input v-model="newSeason" size="small" placeholder="新赛季名称，如 2026S1" style="width: 200px" />
              <el-button size="small" @click="addSeason">添加</el-button>
            </div>
            <el-table :data="seasons" size="small" border max-height="200">
              <el-table-column label="赛季" prop="name" />
              <el-table-column label="创建时间" prop="create_time" width="150" />
              <el-table-column label="操作" width="80" align="center">
                <template #default="{ row }">
                  <el-button size="small" text type="danger" @click="removeSeason(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </el-col>
      </el-row>

      <div v-if="isAdmin" class="card">
        <div class="card-title">
          英雄字典
          <span class="hint">{{ champions.length }} 个英雄，支持新增与别名维护（别名用于录入页拼音/简称搜索）</span>
          <span style="flex: 1"></span>
          <el-input v-model="champKeyword" size="small" placeholder="搜索英雄" clearable style="width: 180px" />
          <el-button size="small" style="margin-left: 8px" @click="addChampionDialog = true">新增英雄</el-button>
        </div>
        <el-table :data="filteredChampions" size="small" border max-height="360">
          <el-table-column label="英雄名称" prop="champion_name" width="140" />
          <el-table-column label="别名 / 俗称" prop="alias" />
          <el-table-column label="操作" width="150" align="center">
            <template #default="{ row }">
              <el-button size="small" text type="primary" @click="editChampion(row)">编辑</el-button>
              <el-button size="small" text type="danger" @click="removeChampion(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>

    <el-dialog v-model="addChampionDialog" title="新增英雄" width="min(92vw, 420px)">
      <el-form label-width="80px">
        <el-form-item label="名称"><el-input v-model="champForm.name" /></el-form-item>
        <el-form-item label="别名"><el-input v-model="champForm.alias" placeholder="如：剑魔、亚索、压缩" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addChampionDialog = false">取消</el-button>
        <el-button type="primary" @click="createChampion">保存</el-button>
      </template>
    </el-dialog>

    <div v-if="task.visible" class="task-overlay" role="dialog" aria-modal="true" aria-busy="true">
      <div class="task-panel">
        <div class="task-kicker">LONG TASK · 长任务进行中</div>
        <div class="task-title">{{ task.title }}</div>
        <div class="task-stage">{{ task.stage }}</div>
        <div class="task-bar">
          <div class="task-bar-inner" :style="{ width: task.percent + '%' }"></div>
        </div>
        <div class="task-meta">
          <span>{{ task.percent }}%</span>
          <span>{{ task.detail }}</span>
        </div>
        <div class="task-warning">
          <strong>不要关闭页面</strong>：{{ task.warning }}
        </div>
        <div v-if="task.cancellable && !task.error" class="task-cancel-row">
          <span>取消只会停止本次下载，不会修改现有数据。</span>
          <el-button size="small" type="danger" plain :loading="task.cancelling" @click="cancelBackup">
            {{ task.cancelling ? '正在取消…' : '取消下载' }}
          </el-button>
        </div>
        <div v-if="task.error" class="task-result">{{ task.error }}</div>
        <div v-if="task.error" style="margin-top: 12px; text-align: right">
          <el-button size="small" @click="closeTask">关闭</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onActivated, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, db, parseTags, fmt } from '../api'
import { isAdmin, isSuper } from '../auth'
import { DIM_LABELS, DIM_ORDER, DIM_METRICS, METRIC_LABELS, POSITIONS, DIM_WEIGHTS, SUB_WEIGHTS, defaultWeightsConfig, gradeOf, SCORE_SCALES, DEFAULT_SCALE } from '../scoring'

defineOptions({ name: 'DataView' })

const emit = defineEmits(['changed'])

const overview = ref({})
const dbInfo = ref({ size: 0, file: '' })
const champions = ref([])
const champKeyword = ref('')
const seasons = ref([])
const newSeason = ref('')
const addChampionDialog = ref(false)
const champForm = reactive({ name: '', alias: '' })

const auditRows = ref([])
const auditing = ref(false)
const auditDone = ref(false)

const canUseModel = true
const isWeb = !!(window.api && window.api.uploadFile)
const scoreInfo = ref({})
const isOptimized = computed(() => (scoreInfo.value.model || {}).id === 'optimized')
const recalibrating = ref(false)

// 长任务统一进度：备份 / 恢复 / 重新标定共用一层遮罩，明确阶段和“不要关闭页面”
const task = reactive({
  visible: false,
  kind: '',
  cancellable: false,
  cancelling: false,
  title: '',
  stage: '',
  percent: 0,
  detail: '',
  warning: '',
  error: ''
})
let taskTicker = null
let backupAbort = null

function stopTaskTicker() {
  if (taskTicker) {
    clearInterval(taskTicker)
    taskTicker = null
  }
}

function beginTask(kind, title, warning) {
  stopTaskTicker()
  Object.assign(task, {
    visible: true,
    kind,
    cancellable: kind === 'backup' && api.web === true,
    cancelling: false,
    title,
    stage: '准备中…',
    percent: 3,
    detail: '',
    warning,
    error: ''
  })
}

function updateTaskProgress(p = {}) {
  if (!task.visible) return
  if (typeof p.percent === 'number' && Number.isFinite(p.percent)) {
    task.percent = Math.max(0, Math.min(100, Math.round(p.percent)))
  }
  if (p.message) task.stage = p.message
  if (p.loaded != null && p.total) {
    task.detail = `${fmtSize(p.loaded)} / ${fmtSize(p.total)}`
  }
}

function finishTask(message) {
  stopTaskTicker()
  task.cancellable = false
  task.cancelling = false
  task.percent = 100
  task.stage = message || '已完成'
}

function failTask(title, e) {
  stopTaskTicker()
  task.cancellable = false
  task.cancelling = false
  task.title = title
  task.stage = '任务已停止，未完成'
  task.error = String(e?.message || e || '未知错误')
}

function closeTask() {
  stopTaskTicker()
  task.visible = false
  task.kind = ''
  task.cancellable = false
  task.cancelling = false
  task.error = ''
}

function cancelBackup() {
  if (!task.cancellable || task.cancelling || task.error) return
  task.cancelling = true
  task.stage = '正在停止下载…'
  if (backupAbort) backupAbort.abort()
}

function isCanceledError(e) {
  return e?.name === 'AbortError' || /下载已取消|取消/.test(String(e?.message || ''))
}

function fmtSize(n) {
  const v = Number(n) || 0
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB'
  if (v >= 1024) return (v / 1024).toFixed(1) + ' KB'
  return v + ' B'
}

// 评分调参（位置差距保留比例 %，胜负系数 ±%）
const tuning = reactive({ posKeep: 30, winMod: 8 })
const modelPick = ref('default')
const modelSaving = ref(false)

// 排行榜默认最少场次（写进 settings.ranking_min_games）
const rankMinGames = ref(6)
const rankMinSaved = ref(6)
const rankMinSaving = ref(false)

async function saveRankMinGames() {
  const v = Number(rankMinGames.value)
  if (!v || v < 1) {
    ElMessage.warning('最少场次至少为 1')
    return
  }
  rankMinSaving.value = true
  try {
    await db('saveSettings', { ranking_min_games: v })
    rankMinSaved.value = v
    ElMessage.success(`排行榜默认最少场次已设为 ${v} 场`)
  } catch (e) {
    ElMessage.error('保存失败：' + (e?.message || e))
  } finally {
    rankMinSaving.value = false
  }
}

async function applyModel() {
  modelSaving.value = true
  try {
    const r = await db('setScoringModel', modelPick.value)
    scoreInfo.value = await db('scoringInfo')
    syncTuningFromInfo()
    modelPick.value = (scoreInfo.value.model || {}).id || 'default'
    const label = (scoreInfo.value.model || {}).label || modelPick.value
    if (r && r.changed) ElMessage.success(`已切换到「${label}」，重算 ${r.matches} 场`)
    else ElMessage.info('已经是这个模型，无需切换')
    emit('changed')
  } catch (e) {
    ElMessage.error('切换失败：' + (e?.message || e))
  } finally {
    modelSaving.value = false
  }
}

function syncTuningFromInfo() {
  tuning.posKeep = Math.round(Number(scoreInfo.value.pos_keep ?? 0.3) * 100)
  tuning.winMod = Math.round(Number(scoreInfo.value.win_delta ?? 0.08) * 100)
  modelPick.value = (scoreInfo.value.model || {}).id || 'default'
}
const tuningSaving = ref(false)
// 优化模型 4.0 的标定自检表
const V4_METRIC_LABEL = {
  damageRatio: '伤害占比',
  damageConversion: '伤转率',
  tankRatio: '承伤占比',
  participation: '参团率',
  kda: '标准KDA',
  deathShare: '死亡占比',
  wardPerMin: '分钟插眼',
  laneGoldDiff: '对位经济差',
  laneDamageDiff: '对位伤害差'
}
const selfcheckRows = computed(() => {
  const sc = scoreInfo.value.selfcheck
  if (!sc) return []
  return Object.keys(sc).map((pos) => ({ position: pos, ...sc[pos] }))
})
const selfcheckMetrics = computed(() => {
  const sc = scoreInfo.value.selfcheck
  if (!sc) return []
  const keys = new Set()
  for (const pos of Object.keys(sc)) for (const k of Object.keys(sc[pos])) keys.add(k)
  return [...keys].map((k) => ({ key: k, label: V4_METRIC_LABEL[k] || k }))
})
const posGap = computed(() => {
  const arr = (scoreInfo.value.byPos || []).map((x) => Number(x.avg_score)).filter((v) => Number.isFinite(v))
  if (!arr.length) return '—'
  return (Math.max(...arr) - Math.min(...arr)).toFixed(2)
})

async function applyTuning() {
  tuningSaving.value = true
  try {
    const r = await db('recalibrate', {
      posKeep: Number(tuning.posKeep) / 100,
      winMod: Number(tuning.winMod) / 100
    })
    scoreInfo.value = await db('scoringInfo')
    const parts = (scoreInfo.value.byPos || []).map((x) => `${x.position} ${fmt(x.avg_score, 2)}`).join('，')
    ElMessage.success(`已按「保留 ${tuning.posKeep}% 位置差距 / 胜负 ±${tuning.winMod}%」重算 ${r.matches} 场：${parts}`)
    emit('changed')
  } catch (e) {
    ElMessage.error('应用失败：' + (e?.message || e))
  } finally {
    tuningSaving.value = false
  }
}

function resetTuning() {
  tuning.posKeep = isOptimized.value ? 0 : 30
  tuning.winMod = isOptimized.value ? 4 : 8
  applyTuning()
}

async function recalibrate() {
  beginTask(
    'recalibrate',
    '正在重新标定并重算全部对局',
    '标定会按位置重算分位阈值和评分，数据量越大耗时越长；期间不要刷新页面或重复点击标定。'
  )
  task.percent = 6
  task.stage = '读取对局与英雄明细…'
  taskTicker = setInterval(() => {
    if (!task.visible) return
    task.percent = Math.min(88, task.percent + 6)
    task.stage =
      task.percent < 30
        ? '读取对局与英雄明细…'
        : task.percent < 62
          ? '按位置计算分位阈值与位置系数…'
          : '写入标定结果并重算评分…'
  }, 900)
  recalibrating.value = true
  try {
    const r = await db('recalibrate')
    scoreInfo.value = await db('scoringInfo')
    const parts = (scoreInfo.value.byPos || []).map((x) => `${x.position} ${fmt(x.avg_score, 2)}`).join('，')
    finishTask('标定完成，已重算全部对局')
    ElMessage.success(`已重新标定 ${r.matches} 场，五位置均分：${parts}`)
    emit('changed')
    setTimeout(closeTask, 700)
  } catch (e) {
    failTask('重新标定失败', e)
    ElMessage.error('标定失败：' + (e?.message || e))
  } finally {
    recalibrating.value = false
    stopTaskTicker()
  }
}

async function runAudit() {
  auditing.value = true
  try {
    auditRows.value = (await db('dataAudit')) || []
    auditDone.value = true
    if (!auditRows.value.length) ElMessage.success('体检通过，没有发现明显异常')
  } catch (e) {
    ElMessage.error('体检失败：' + (e?.message || e))
  } finally {
    auditing.value = false
  }
}

const activePos = ref('上单')
const scoreScale = ref(DEFAULT_SCALE)
const posList = reactive(
  POSITIONS.map((pos) => ({
    key: pos,
    dims: DIM_ORDER.map((k) => ({ key: k, label: DIM_LABELS[k], value: DIM_WEIGHTS[pos][k] })),
    groups: DIM_ORDER.map((k) => ({
      dim: k,
      label: DIM_LABELS[k],
      rows: DIM_METRICS[k].map((mk) => ({ key: mk, label: METRIC_LABELS[mk] || mk, value: SUB_WEIGHTS[pos][k][mk] || 0 }))
    }))
  }))
)

function dimSum(t) {
  return t.dims.reduce((s, d) => s + Number(d.value || 0), 0)
}

const filteredChampions = computed(() => {
  const k = champKeyword.value.trim()
  if (!k) return champions.value
  return champions.value.filter(
    (c) => (c.champion_name || '').includes(k) || (c.alias || '').includes(k)
  )
})

async function loadAll() {
  overview.value = await db('overview')
  dbInfo.value = await db('dbStats')
  champions.value = await db('listChampions')
  seasons.value = await db('listSeasons')
  scoreInfo.value = (await db('scoringInfo')) || {}
  syncTuningFromInfo()
  const s = await db('getSettings')
  applyWeightsFromSettings(s.weights)
  const rmg = Number(s.ranking_min_games)
  rankMinSaved.value = rmg > 0 ? rmg : 6
  rankMinGames.value = rankMinSaved.value
}

/** 读设置里的权重：v3 直接用，旧版（v2 文档口径/更早）一律回落默认 v3 */
function applyWeightsFromSettings(cfg) {
  const def = defaultWeightsConfig()
  const ok = cfg && cfg.version === 3 && cfg.positions
  scoreScale.value = ok && Number(cfg.scale) > 0 ? Number(cfg.scale) : DEFAULT_SCALE
  for (const t of posList) {
    const src = ok && cfg.positions[t.key] ? cfg.positions[t.key] : def.positions[t.key]
    for (const d of t.dims) {
      const v = Number((src.dim || {})[d.key])
      d.value = Number.isFinite(v) && v > 0 ? Math.round(v) : def.positions[t.key].dim[d.key]
    }
    for (const g of t.groups) {
      for (const row of g.rows) {
        const v = Number((((src.sub || {})[g.dim] || {})[row.key]))
        row.value = Number.isFinite(v) && v >= 0 ? Math.round(v) : def.positions[t.key].sub[g.dim][row.key]
      }
    }
  }
}

async function openDataDir() {
  await api.openDataDir()
}

async function exportDetails() {
  const rows = await db('exportDetails', { season: 'all' })
  const headers = [
    '对局ID', '对局时间', '时长(分)', '赛季', '败方击杀', '胜方击杀', '选手', '游戏ID', '英雄', '位置', '结果', 'MVP',
    '击杀', '死亡', '助攻', '经济', '英雄伤害', '承受伤害', '参团率%', '插眼', '评价分',
    '伤害占比%', '承伤占比%', '伤转率', '承伤差(pt)', 'KDA',
    '经济占比%', '经济兑现率', '分钟伤害', '分钟经济', '伤害承伤比', '分钟插眼', '视野经济比(不计分)',
    '击杀参与度%', '死亡代价', '助攻占比%', '标签', '综合评分(0-10)', '评级', '本局排名'
  ]
  const data = rows.map((r) => [
    r.match_id, r.match_time, r.duration, r.season, r.team_red_kills, r.team_blue_kills,
    r.person_name || '', r.player_id, r.champion_name, r.position, r.is_win ? '胜' : '负', r.is_mvp ? 'MVP' : '',
    r.kills, r.deaths, r.assists, r.gold, r.damage, r.damage_taken, r.team_participation, r.ward_placed, r.score,
    r.damage_ratio, r.tank_ratio, r.damage_conversion, r.tank_conversion, r.kda_factor,
    r.gold_ratio, r.economy_rate, r.damage_per_min, r.gold_per_min, r.damage_tank_ratio, r.ward_per_min, r.vision_gold,
    r.kill_participation, r.death_cost, r.assist_ratio, parseTags(r.tags).join('/'), r.comprehensive_score,
    gradeOf(r.comprehensive_score).letter, r.match_rank
  ])
  const res = await api.exportCsv({ filename: `对局明细-${Date.now()}.csv`, headers, rows: data })
  if (res?.ok) ElMessage.success('已导出：' + res.path)
}

async function exportRanking() {
  const rows = await db('ranking', { metric: 'avg_score', order: 'desc', season: 'all', minGames: 1 })
  const headers = [
    '排名', '选手', '游戏账号', '场次', '胜场', '胜率%', '场均击杀', '场均死亡', '场均助攻', '场均KDA', '场均经济',
    '场均伤害', '场均承伤', '参团率%', '伤害占比%', '承伤占比%', '伤转率', '承伤差(pt)',
    '场均经济兑现率', '分钟伤害', '分钟插眼', '平均评分(0-10)', '评级', 'MVP次数'
  ]
  const data = rows.map((r, i) => [
    i + 1, r.name || r.display_name || r.player_id, (r.accounts || []).join(' / '),
    r.games, r.wins, r.win_rate, r.avg_kills, r.avg_deaths, r.avg_assists,
    r.avg_kda, r.avg_gold, r.avg_damage, r.avg_tank, r.avg_participation, r.avg_damage_ratio, r.avg_tank_ratio,
    r.avg_damage_conversion, r.avg_tank_conversion, r.avg_economy, r.avg_damage_per_min, r.avg_ward_per_min,
    r.avg_score, gradeOf(r.avg_score).letter, r.mvp_count
  ])
  const res = await api.exportCsv({ filename: `选手排行榜-${Date.now()}.csv`, headers, rows: data })
  if (res?.ok) ElMessage.success('已导出：' + res.path)
}

async function exportMatches() {
  const res = await db('listMatches', { season: 'all', limit: 100000 })
  const headers = ['对局ID', '对局时间', '时长(分)', '赛季', '败方击杀', '胜方击杀', '参战选手', '录入时间']
  const data = (res.rows || []).map((r) => [
    r.match_id, r.match_time, r.duration, r.season, r.team_red_kills, r.team_blue_kills,
    (r.details || []).map((d) => d.player_id + (d.champion_name ? '(' + d.champion_name + ')' : '')).join(' / '),
    r.create_time
  ])
  const r2 = await api.exportCsv({ filename: `对局清单-${Date.now()}.csv`, headers, rows: data })
  if (r2?.ok) ElMessage.success('已导出：' + r2.path)
}

async function backup() {
  backupAbort = new AbortController()
  beginTask(
    'backup',
    '正在生成完整备份',
    '打包期间服务器会读取数据库、账号、截图和赛季信息，耗时取决于数据量；期间不要重复点击备份。'
  )
  try {
    const r = await api.backupDb((p) => updateTaskProgress(p), backupAbort.signal)
    finishTask('备份完成，浏览器正在保存文件…')
    if (r?.ok) ElMessage.success('完整备份完成：' + r.path)
    setTimeout(closeTask, 700)
  } catch (e) {
    if (backupAbort?.signal.aborted || isCanceledError(e)) {
      closeTask()
      ElMessage.info('已取消下载完整备份')
    } else {
      failTask('备份失败', e)
    }
  } finally {
    backupAbort = null
  }
}

async function restore() {
  try {
    await ElMessageBox.confirm(
      '恢复会覆盖当前数据库、管理员账号与密码、会话密钥、截图和赛季信息。恢复前会自动生成一份当前完整备份。恢复完成后需要用备份里的账号重新登录，确定继续？',
      '完整恢复',
      {
        type: 'warning',
        confirmButtonText: '选择备份文件',
        cancelButtonText: '取消'
      }
    )
  } catch (e) {
    return
  }
  beginTask(
    'restore',
    '正在从完整备份恢复',
    '恢复期间服务器会覆盖数据库和截图，请不要刷新、关闭页面或再次点击恢复；完成后页面会自动刷新并需要重新登录。'
  )
  try {
    const r = await api.restoreDb((p) => updateTaskProgress(p))
    if (!r?.ok) {
      closeTask()
      return
    }
    finishTask('恢复完成，页面即将刷新，请用备份里的账号重新登录…')
    ElMessage.success('完整恢复完成，页面即将刷新')
    setTimeout(() => window.location.reload(), 1100)
  } catch (e) {
    failTask('恢复失败', e)
  }
}

async function saveWeights() {
  const bad = posList.find((t) => dimSum(t) <= 0)
  if (bad) {
    ElMessage.warning(`「${bad.key}」的四维权重合计必须大于 0`)
    return
  }
  const cfg = { version: 3, scale: Number(scoreScale.value) || DEFAULT_SCALE, positions: {} }
  for (const t of posList) {
    const dim = {}
    for (const d of t.dims) dim[d.key] = Number(d.value || 0)
    const sub = {}
    for (const g of t.groups) {
      sub[g.dim] = {}
      let sum = 0
      for (const r of g.rows) {
        sub[g.dim][r.key] = Number(r.value || 0)
        sum += Number(r.value || 0)
      }
      if (sum <= 0) {
        ElMessage.warning(`「${t.key}」的${g.label}子权重合计必须大于 0`)
        return
      }
    }
    cfg.positions[t.key] = { dim, sub }
  }
  await db('saveSettings', { weights: cfg })
  // 权重变了 → 位置均分也会变，必须重新标定（阈值表 + 位置系数）
  const r = await db('recalibrate')
  scoreInfo.value = await db('scoringInfo')
  ElMessage.success(`权重已保存，已按位置公平校准重算 ${r.matches} 场对局`)
  emit('changed')
}

function resetWeights() {
  applyWeightsFromSettings(null)
  ElMessage.info('已恢复默认权重，记得点「保存并重算全部对局」')
}

async function addSeason() {
  if (!newSeason.value.trim()) return
  try {
    await db('addSeason', newSeason.value.trim())
    newSeason.value = ''
    seasons.value = await db('listSeasons')
    ElMessage.success('赛季已添加')
  } catch (e) {
    ElMessage.error(String(e.message || e))
  }
}

async function removeSeason(row) {
  try {
    await ElMessageBox.confirm(
      `删除赛季「${row.name}」？该赛季下的对局不会被删，会自动归到剩下的第一个赛季（若没有其它赛季则新建「未分季」）。`,
      '删除赛季',
      { type: 'warning' }
    )
  } catch (e) {
    return
  }
  try {
    const r = await db('deleteSeason', row.name)
    seasons.value = await db('listSeasons')
    ElMessage.success(r.moved ? `已删除，${r.moved} 场对局归到「${r.target}」` : '已删除')
    emit('changed')
  } catch (e) {
    ElMessage.error(String(e.message || e))
  }
}

function createChampion() {
  const name = champForm.name.trim()
  if (!name) return
  db('addChampion', { name, alias: champForm.alias }).then(async () => {
    addChampionDialog.value = false
    champForm.name = ''
    champForm.alias = ''
    champions.value = await db('listChampions')
    ElMessage.success('英雄已添加')
  }).catch((e) => {
    ElMessage.error(String(e.message || e))
  })
}

async function editChampion(row) {
  try {
    const { value } = await ElMessageBox.prompt('修改英雄别名（多个别名用空格分隔）', row.champion_name, {
      inputValue: row.alias || '',
      confirmButtonText: '保存',
      cancelButtonText: '取消'
    })
    await db('updateChampion', { id: row.champion_id, name: row.champion_name, alias: value })
    champions.value = await db('listChampions')
    ElMessage.success('已保存')
  } catch (e) {
    /* cancel */
  }
}

async function removeChampion(row) {
  try {
    await ElMessageBox.confirm(`删除英雄「${row.champion_name}」？历史对局中的英雄名不会变。`, '删除英雄', {
      type: 'warning'
    })
  } catch (e) {
    return
  }
  await db('deleteChampion', row.champion_id)
  champions.value = await db('listChampions')
  ElMessage.success('已删除')
}

onMounted(loadAll)

// 组件被 keep-alive 缓存：再次进入时只刷新计数类数据，不覆盖正在编辑的权重/调参
let activatedOnce = false
onActivated(async () => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  try {
    overview.value = await db('overview')
    dbInfo.value = await db('dbStats')
    champions.value = await db('listChampions')
    seasons.value = await db('listSeasons')
  } catch (e) {
    // 刷新失败保留原状态，不打断编辑
  }
})
</script>

<style scoped>
.weight-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-2);
  margin-bottom: 2px;
}
.kpi-2col {
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
}
.calib-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.calib-cell {
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 8px;
  padding: 8px 6px;
  text-align: center;
}
.calib-pos {
  font-size: 11.5px;
  color: var(--text-3);
}
.calib-score {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1.3;
}
.calib-sub {
  font-size: 10.5px;
  color: var(--text-3);
}
</style>

