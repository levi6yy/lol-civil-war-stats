// 英雄联盟内战综合评分引擎 · V3「位置公平校准」（在 V2/文档 2.0 基础上修正位置偏差）
//
// 结构：4 大维度（伤害线 / 经济线 / 作战线 / 视野线）
//   → 每个维度内若干子指标，按位置配子权重
//   → 子指标用 S/A/B/C/D 五级阈值线性换算成 0~10 分
//   → 维度得分 = 子指标得分加权
//   → 基础分 = 四维得分 × 位置维度权重（0~10）
//   → 乘以动态修正（胜负 / 时长 / 英雄定位）× 位置校准系数
//   → 保留 1 位小数，按总分映射 S/A/B/C/D 评级
//
// V3 相对文档 2.0 的三处偏离（都是为了五个位置可比）：
//   1) 承伤口径：文档的「承伤转化率 = 承伤占比 ÷ 经济占比」对低经济位置（辅助）天然放大，
//      改为「承伤差 = 承伤占比 − 经济占比」（百分点），同一个除法偏差被消掉。
//      视野线删掉「视野经济比」（与分钟插眼信息重复），只保留分钟插眼。
//   2) 阈值来源：改为「本库同位置历史分位 P82 / P60 / P40 / P18」，不再用职业赛事绝对线
//      （文档线对打野插眼、上单插眼严重错位）。文档阈值只作为样本不足时的兜底。
//   3) 位置校准：算完再乘位置系数 k（= 目标分 7.0 ÷ 该位置实际均分），使五位置均分一致。
//
// 设置里保存了 scoring_calib（分位阈值表）与 pos_calib（位置系数），
// 评分体系版本变更时由 db.recalibrate() 三遍重算生成。

const DIM_LABELS = {
  damage: '伤害线',
  economy: '经济线',
  combat: '作战线',
  vision: '视野线'
}

const DIM_ORDER = ['damage', 'economy', 'combat', 'vision']

// 各维度包含哪些子指标（顺序即展示顺序）
const DIM_METRICS = {
  damage: ['damageRatio', 'damagePerMin', 'damageConversion', 'tankRatio', 'tankConversion', 'damageTankRatio'],
  economy: ['goldPerMin', 'goldRatio', 'economyRate'],
  combat: ['kda', 'participation', 'killParticipation', 'assistRatio', 'deathCost'],
  vision: ['wardPerMin']
}

const METRIC_LABELS = {
  damageConversion: '伤转率',
  damageRatio: '伤害占比',
  damagePerMin: '分钟伤害',
  tankConversion: '承伤差',
  tankRatio: '承伤占比',
  damageTankRatio: '伤害承伤比',
  goldPerMin: '分钟经济',
  goldRatio: '经济占比',
  economyRate: '经济兑现率',
  kda: '标准KDA',
  killParticipation: '击杀参与度',
  deathCost: '死亡代价',
  wardPerMin: '分钟插眼',
  visionGold: '视野经济比（不计分）',
  assistRatio: '助攻占比',
  participation: '参团率'
}

const POSITIONS = ['上单', '打野', '中单', 'ADC', '辅助']
const DEFAULT_POSITION = '未分路'

// 四大维度总权重（%）——V3 收敛版：辅助/打野的视野权重下调，差额并入作战线
const DIM_WEIGHTS = {
  上单: { damage: 30, economy: 20, combat: 40, vision: 10 },
  打野: { damage: 25, economy: 20, combat: 45, vision: 10 },
  中单: { damage: 40, economy: 30, combat: 25, vision: 5 },
  ADC: { damage: 40, economy: 30, combat: 25, vision: 5 },
  辅助: { damage: 10, economy: 10, combat: 50, vision: 30 },
  // 未分路：五位置折中
  未分路: { damage: 33, economy: 24, combat: 35, vision: 8 }
}

// 子指标权重（%），同维度内合计 100
const SUB_WEIGHTS = {
  上单: {
    damage: { damageRatio: 20, damagePerMin: 15, damageConversion: 15, tankRatio: 30, tankConversion: 15, damageTankRatio: 5 },
    economy: { goldPerMin: 30, goldRatio: 30, economyRate: 40 },
    combat: { kda: 30, participation: 25, killParticipation: 15, assistRatio: 15, deathCost: 15 },
    vision: { wardPerMin: 100 }
  },
  打野: {
    damage: { damageRatio: 25, damagePerMin: 20, damageConversion: 20, tankRatio: 20, tankConversion: 10, damageTankRatio: 5 },
    economy: { goldPerMin: 30, goldRatio: 30, economyRate: 40 },
    combat: { kda: 25, participation: 30, killParticipation: 15, assistRatio: 20, deathCost: 10 },
    vision: { wardPerMin: 100 }
  },
  中单: {
    damage: { damageRatio: 30, damagePerMin: 25, damageConversion: 25, tankRatio: 10, tankConversion: 5, damageTankRatio: 5 },
    economy: { goldPerMin: 35, goldRatio: 30, economyRate: 35 },
    combat: { kda: 30, participation: 25, killParticipation: 20, assistRatio: 15, deathCost: 10 },
    vision: { wardPerMin: 100 }
  },
  ADC: {
    damage: { damageRatio: 30, damagePerMin: 30, damageConversion: 25, tankRatio: 5, tankConversion: 5, damageTankRatio: 5 },
    economy: { goldPerMin: 35, goldRatio: 30, economyRate: 35 },
    combat: { kda: 30, participation: 20, killParticipation: 25, assistRatio: 15, deathCost: 10 },
    vision: { wardPerMin: 100 }
  },
  辅助: {
    damage: { damageRatio: 20, damagePerMin: 15, damageConversion: 20, tankRatio: 25, tankConversion: 15, damageTankRatio: 5 },
    economy: { goldPerMin: 20, goldRatio: 20, economyRate: 60 },
    combat: { kda: 20, participation: 30, killParticipation: 5, assistRatio: 35, deathCost: 10 },
    vision: { wardPerMin: 100 }
  },
  未分路: {
    damage: { damageRatio: 25, damagePerMin: 20, damageConversion: 20, tankRatio: 20, tankConversion: 10, damageTankRatio: 5 },
    economy: { goldPerMin: 30, goldRatio: 30, economyRate: 40 },
    combat: { kda: 28, participation: 27, killParticipation: 15, assistRatio: 18, deathCost: 12 },
    vision: { wardPerMin: 100 }
  }
}

// 五级阈值：byPos = [S下限, A下限, B下限, C下限]，低于 C 下限即 D
// dir: 'up' 越高越好；'down' 越低越好（仅辅助分钟经济）
const THRESHOLDS = {
  damageConversion: {
    label: '伤转率', dir: 'up', doc: true,
    byPos: {
      上单: [1.30, 1.00, 0.80, 0.60],
      打野: [1.40, 1.10, 0.90, 0.70],
      中单: [1.70, 1.40, 1.10, 0.80],
      ADC: [1.80, 1.50, 1.20, 0.90],
      辅助: [0.80, 0.60, 0.40, 0.20]
    }
  },
  tankRatio: {
    label: '承伤占比', dir: 'up', doc: true,
    byPos: {
      上单: [30, 25, 20, 15],
      打野: [25, 20, 15, 10],
      中单: [18, 14, 10, 6],
      ADC: [15, 12, 9, 6],
      辅助: [22, 18, 14, 10]
    }
  },
  damagePerMin: {
    label: '分钟伤害', dir: 'up', doc: true,
    byPos: {
      上单: [550, 450, 350, 250],
      打野: [500, 400, 300, 200],
      中单: [750, 600, 450, 300],
      ADC: [800, 650, 500, 350],
      辅助: [200, 150, 100, 50]
    }
  },
  economyRate: {
    label: '经济兑现率', dir: 'up', doc: true,
    byPos: {
      上单: [1.0, 0.8, 0.6, 0.4],
      打野: [1.1, 0.9, 0.7, 0.5],
      中单: [1.2, 1.0, 0.8, 0.6],
      ADC: [1.2, 1.0, 0.8, 0.6],
      辅助: [0.8, 0.6, 0.4, 0.2]
    }
  },
  goldPerMin: {
    label: '分钟经济', dir: 'up', doc: true,
    byPos: {
      上单: [430, 380, 330, 280],
      打野: [420, 370, 320, 270],
      中单: [450, 400, 350, 300],
      ADC: [480, 430, 380, 330],
      辅助: [300, 330, 360, 400]
    }
  },
  kda: {
    label: '标准KDA', dir: 'up', doc: true,
    byPos: {
      上单: [5.0, 3.5, 2.0, 1.2],
      打野: [5.0, 3.5, 2.0, 1.2],
      中单: [6.0, 4.0, 2.5, 1.5],
      ADC: [6.0, 4.0, 2.5, 1.5],
      辅助: [4.0, 3.0, 2.0, 1.0]
    }
  },
  participation: {
    label: '参团率', dir: 'up', doc: true,
    byPos: {
      上单: [70, 60, 50, 40],
      打野: [80, 70, 60, 50],
      中单: [75, 65, 55, 45],
      ADC: [70, 60, 50, 40],
      辅助: [80, 70, 60, 50]
    }
  },
  wardPerMin: {
    label: '分钟插眼', dir: 'up', doc: true,
    byPos: {
      上单: [0.30, 0.25, 0.20, 0.15],
      打野: [0.60, 0.50, 0.40, 0.30],
      中单: [0.30, 0.25, 0.20, 0.15],
      ADC: [0.25, 0.20, 0.15, 0.10],
      辅助: [1.20, 1.00, 0.80, 0.60]
    }
  },
  // ---------- 以下文档未给阈值，按同位置实测量级自定 ----------
  damageRatio: {
    label: '伤害占比', dir: 'up', doc: false,
    byPos: {
      上单: [26, 23, 20, 17],
      打野: [26, 22, 19, 16],
      中单: [30, 27, 24, 20],
      ADC: [32, 28, 25, 21],
      辅助: [12, 10, 8, 6]
    }
  },
  // 承伤差 = 承伤占比 − 经济占比（百分点）。V3 口径，替代文档的「承伤转化率」除法
  tankConversion: {
    label: '承伤差', dir: 'up', doc: false,
    byPos: {
      上单: [10, 6, 3, 0],
      打野: [6, 3, 0, -3],
      中单: [0, -3, -6, -9],
      ADC: [-2, -5, -8, -11],
      辅助: [8, 4, 1, -2]
    }
  },
  damageTankRatio: {
    label: '伤害承伤比', dir: 'up', doc: false,
    byPos: {
      上单: [1.00, 0.85, 0.70, 0.55],
      打野: [1.20, 1.00, 0.82, 0.64],
      中单: [2.00, 1.65, 1.30, 0.95],
      ADC: [2.60, 2.10, 1.65, 1.20],
      辅助: [0.90, 0.75, 0.60, 0.45]
    }
  },
  killParticipation: {
    label: '击杀参与度', dir: 'up', doc: false,
    byPos: {
      上单: [25, 20, 16, 12],
      打野: [30, 25, 20, 15],
      中单: [30, 25, 20, 15],
      ADC: [32, 27, 22, 17],
      辅助: [12, 9.5, 7.5, 5.5]
    }
  },
  assistRatio: {
    label: '助攻占比', dir: 'up', doc: false,
    byPos: {
      上单: [20, 16.5, 13.5, 10.5],
      打野: [24, 20, 16.5, 13],
      中单: [22, 18.5, 15, 11.5],
      ADC: [22, 18.5, 15, 11.5],
      辅助: [30, 26, 22, 17]
    }
  },
  deathCost: {
    label: '死亡代价', dir: 'up', doc: false,
    byPos: {
      上单: [6000, 4500, 3500, 2500],
      打野: [5500, 4200, 3200, 2300],
      中单: [6000, 4600, 3500, 2500],
      ADC: [6500, 5000, 3800, 2700],
      辅助: [3000, 2400, 1900, 1400]
    }
  }
}

// 胜负修正系数默认值（界面上可调，保存在 settings.scoring_tuning）
const WIN_MOD_WIN = 1.08
const WIN_MOD_LOSE = 0.92
// 当前生效的胜负修正（运行时由 db.loadRuntime 注入）
let ACTIVE_WIN_MOD = { win: WIN_MOD_WIN, lose: WIN_MOD_LOSE }

function setWinMod(winMod) {
  const w = Number(winMod)
  if (!isFinite(w) || w < 0) return
  const delta = clamp(w, 0, 0.3)
  ACTIVE_WIN_MOD = { win: round(1 + delta, 4), lose: round(1 - delta, 4) }
}

function getWinMod() {
  return { ...ACTIVE_WIN_MOD, delta: round(ACTIVE_WIN_MOD.win - 1, 4) }
}

const GRADES = [
  { min: 8.5, letter: 'S', label: '统治级', color: '#ff7a45' },
  { min: 7.0, letter: 'A', label: '优秀', color: '#ffd166' },
  { min: 5.0, letter: 'B', label: '合格', color: '#4fc3f7' },
  { min: 3.0, letter: 'C', label: '不佳', color: '#9aa4b2' },
  { min: -Infinity, letter: 'D', label: '失常', color: '#8b95a5' }
]

function gradeOf(score) {
  if (score == null || !isFinite(score)) return { letter: '—', label: '无数据', color: '#8b95a5' }
  return GRADES.find((g) => score >= g.min)
}

function round(v, n = 2) {
  if (v == null || Number.isNaN(v) || !isFinite(v)) return null
  const p = Math.pow(10, n)
  return Math.round(v * p) / p
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

// ---------------- 内战分位标定 ----------------
// 阈值不再拍脑袋用职业线：直接取本库同位置的历史分位，
// P82→S 线、P60→A 线、P40→B 线、P18→C 线，保证「强」= 比本位置八成的人强。
let ACTIVE_CALIB = null
const CALIB_MIN_SAMPLES = 8
const CALIB_PCTS = [0.82, 0.6, 0.4, 0.18]
// 标定参考先验：文档线放宽到 0.85（即 v2 的兜底线），温和模式下新线向它靠拢
const CALIB_PRIOR_SCALE = 0.85
// 文档中位与本库中位偏离小于档距的这个比例时，认为文档线依然适用，不重新锚定
const CALIB_SNAP_TOL = 0.35

function setCalibration(calib) {
  ACTIVE_CALIB = calib && calib.metrics ? calib : null
  return ACTIVE_CALIB
}

function getCalibration() {
  return ACTIVE_CALIB
}

function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return null
  const idx = (sortedAsc.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sortedAsc[lo]
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo)
}

/** 是否为「越小越好」的指标（目前只有辅助分钟经济按文档口径反向） */
function isReverse(metricKey, position) {
  const t = THRESHOLDS[metricKey]
  return !!t && (t.dir === 'down' || (metricKey === 'goldPerMin' && position === '辅助'))
}

/**
 * 用全库明细生成阈值表
 * method:
 *   'affine'  （默认，温和）保持文档五档梯子的相对形状，只把它平移/缩放到本位置的实际分布：
 *             中位对齐观测中位，S 线与 C 线对齐观测 P82 / P18
 *   'quantile'（激进）每档直接取 P82/P60/P40/P18，各指标分数分布被强行摊平
 * @param {Array} rows match_details 行（需含 position 及各派生指标列）
 */
function buildCalibration(rows, opts = {}) {
  const method = opts.method === 'quantile' ? 'quantile' : 'affine'
  // shrink：新线相对「文档线×0.85」先验的靠拢程度，1=完全采用新线，0=完全用旧线
  const shrink = opts.shrink == null ? 1 : clamp(Number(opts.shrink), 0, 1)
  const minSamples = Number(opts.minSamples) || CALIB_MIN_SAMPLES
  const keys = Object.keys(THRESHOLDS)
  const positions = [...POSITIONS, DEFAULT_POSITION]
  const grouped = {}
  for (const r of rows || []) {
    const pos = r.position || DEFAULT_POSITION
    ;(grouped[pos] = grouped[pos] || []).push(r)
  }
  const metrics = {}
  const samples = {}
  const skipped = []
  for (const key of keys) metrics[key] = {}
  for (const pos of positions) {
    const list = grouped[pos] || []
    samples[pos] = list.length
    if (list.length < minSamples) continue
    for (const key of keys) {
      const vals = list.map((r) => valueOf(r, key)).filter((v) => v != null && isFinite(v))
      if (vals.length < minSamples) {
        skipped.push(`${pos}·${METRIC_LABELS[key] || key}`)
        continue
      }
      vals.sort((a, b) => a - b)
      const pct = CALIB_PCTS.map((p) => percentile(vals, p))
      // 反向指标要转成递增的 [S,A,B,C]（越小越好）
      const docB = docThresholdsOf(key, pos, 1)
      if (!docB) continue
      let b
      if (method === 'quantile') {
        b = isReverse(key, pos) ? [pct[3], pct[2], pct[1], pct[0]] : pct
      } else {
        b = affineLadder(docB, vals, pct, isReverse(key, pos))
        if (b) {
          // 文档线本来就和本库分布对得上（中位数偏离 < 35% 档距）→ 不做重新锚定，直接沿用旧先验
          const docSpan = Math.abs(docB[0] - docB[3]) || 1
          const obsMid = percentile(vals, 0.5)
          const docMid = (docB[1] + docB[2]) / 2
          const drift = Math.abs(obsMid - docMid) / docSpan
          const w = drift <= CALIB_SNAP_TOL ? 0 : shrink
          if (w < 1) {
            // 温和：新线与「文档线×0.85」按 w 加权，避免小样本把尺子一次性挪太远
            const prior = docThresholdsOf(key, pos, CALIB_PRIOR_SCALE) || docB
            b = b.map((v, i) => prior[i] + w * (v - prior[i]))
          }
        }
      }
      if (!b || !(Math.abs(b[0] - b[3]) > 1e-9)) {
        skipped.push(`${pos}·${METRIC_LABELS[key] || key}`)
        continue
      }
      metrics[key][pos] = b.map((v) => round(v, 4))
    }
  }
  return {
    mode: method,
    shrink,
    built_at: new Date().toISOString(),
    min_samples: minSamples,
    samples,
    metrics,
    skipped
  }
}

/**
 * 温和标定：把文档梯子 [b0,b1,b2,b3] 仿射到观测分布
 *   b_new[i] = 观测中位 + (b_doc[i] − 文档中位) × s
 *   s = (观测 P82 − P18) ÷ (文档 b0 − b3)，限制在 0.4~2.5 倍，避免被极端样本拉爆
 * 好处：文档的档距形状（哪一档宽松、哪一档紧凑）保留下来，只修「尺子放错位置」的问题
 */
function affineLadder(docB, sortedVals, pct, reverse) {
  const b = reverse ? [docB[3], docB[2], docB[1], docB[0]].slice() : docB.slice()
  // 统一成「越大越好」的递增梯子再变换
  const hi = reverse ? pct[3] : pct[0]
  const lo = reverse ? pct[0] : pct[3]
  const docHi = b[0]
  const docLo = b[3]
  const docMid = (b[1] + b[2]) / 2
  const obsMid = percentile(sortedVals, 0.5)
  const docSpan = Math.abs(docHi - docLo)
  const obsSpan = Math.abs(hi - lo)
  if (!(docSpan > 1e-9) || !isFinite(obsMid)) return null
  let s = obsSpan > 1e-9 ? obsSpan / docSpan : 1
  s = clamp(s, 0.4, 2.5)
  const out = b.map((v) => obsMid + (v - docMid) * s)
  // 恢复成 [S,A,B,C] 的原始方向
  return reverse ? [out[3], out[2], out[1], out[0]] : out
}

/** 只看文档阈值（忽略标定表），按 scale 放宽 */
function docThresholdsOf(metricKey, position, scale = 1) {
  const t = THRESHOLDS[metricKey]
  if (!t) return null
  let b
  if (t.byPos[position]) b = t.byPos[position].slice()
  else {
    const cols = POSITIONS.map((p) => t.byPos[p]).filter(Boolean)
    if (!cols.length) return null
    b = [0, 1, 2, 3].map((i) => cols.reduce((s, c) => s + c[i], 0) / cols.length)
  }
  const k = Number(scale) > 0 ? Number(scale) : 1
  return k === 1 ? b : b.map((v) => v * k)
}

/** 取某位置的阈值：优先用标定表，样本不足才回落文档阈值（按 scale 放宽） */
function thresholdsOf(metricKey, position, scale = 1) {
  const t = THRESHOLDS[metricKey]
  if (!t) return null
  const cb = ACTIVE_CALIB && ACTIVE_CALIB.metrics && ACTIVE_CALIB.metrics[metricKey]
  if (cb) {
    if (cb[position]) return cb[position].slice()
    if (position === DEFAULT_POSITION) {
      const cols = POSITIONS.map((p) => cb[p]).filter(Boolean)
      if (cols.length) return [0, 1, 2, 3].map((i) => cols.reduce((s, c) => s + c[i], 0) / cols.length)
    }
  }
  return docThresholdsOf(metricKey, position, scale)
}

/**
 * 单项指标 → 0~10 分
 * S:9~10 / A:7~9 / B:5~7 / C:3~5 / D:0~3，区间内线性插值
 */
function scoreIndicator(value, metricKey, position, scale = 1) {
  if (value == null || !isFinite(value)) return null
  const b = thresholdsOf(metricKey, position, scale)
  if (!b) return null
  // 反向指标：辅助分钟经济（越低越好）
  const reverse = isReverse(metricKey, position)

  if (!reverse) {
    const [b0, b1, b2, b3] = b
    if (value >= b0) return clamp(9 + (value - b0) / Math.max(b0 - b1, 1e-9), 9, 10)
    if (value >= b1) return 7 + (2 * (value - b1)) / Math.max(b0 - b1, 1e-9)
    if (value >= b2) return 5 + (2 * (value - b2)) / Math.max(b1 - b2, 1e-9)
    if (value >= b3) return 3 + (2 * (value - b3)) / Math.max(b2 - b3, 1e-9)
    const floor = b3 - (b2 - b3)
    return clamp((3 * (value - floor)) / Math.max(b3 - floor, 1e-9), 0, 3)
  }
  // 反向：值越小越好，阈值本身递增
  const [b0, b1, b2, b3] = b
  if (value <= b0) return clamp(9 + (b0 - value) / Math.max(b1 - b0, 1e-9), 9, 10)
  if (value <= b1) return 7 + (2 * (b1 - value)) / Math.max(b1 - b0, 1e-9)
  if (value <= b2) return 5 + (2 * (b2 - value)) / Math.max(b2 - b1, 1e-9)
  if (value <= b3) return 3 + (2 * (b3 - value)) / Math.max(b3 - b2, 1e-9)
  return clamp(3 - (3 * (value - b3)) / Math.max(b3 - b2, 1e-9), 0, 3)
}

/**
 * 文档阈值口径系数：仅在「样本不足回落文档线」时生效
 * （文档原文允许「根据赛事级别按比例下调阈值适配」）
 */
const DEFAULT_SCALE = 0.85

/** 默认权重配置（v3：口径修正 + 权重收敛） */
function defaultConfig() {
  const positions = {}
  for (const pos of [...POSITIONS, DEFAULT_POSITION]) {
    positions[pos] = {
      dim: { ...DIM_WEIGHTS[pos] },
      sub: JSON.parse(JSON.stringify(SUB_WEIGHTS[pos]))
    }
  }
  return { version: 3, scale: DEFAULT_SCALE, positions }
}

const DEFAULT_TEMPLATES = defaultConfig()

function normalizeDim(dim) {
  const out = {}
  let sum = 0
  for (const [k, v] of Object.entries(dim || {})) {
    const n = Number(v) || 0
    if (n <= 0) continue
    out[k] = n
    sum += n
  }
  if (!sum) return { ...DIM_WEIGHTS[DEFAULT_POSITION] }
  for (const k of Object.keys(out)) out[k] = (out[k] / sum) * 100
  return out
}

function normalizeSub(sub) {
  const out = {}
  for (const dim of DIM_ORDER) {
    const src = (sub && sub[dim]) || {}
    const tmp = {}
    let sum = 0
    for (const k of DIM_METRICS[dim]) {
      const n = Number(src[k]) || 0
      if (n > 0) {
        tmp[k] = n
        sum += n
      }
    }
    if (!sum) {
      for (const k of DIM_METRICS[dim]) tmp[k] = SUB_WEIGHTS[DEFAULT_POSITION][dim][k] || 0
      out[dim] = tmp
      continue
    }
    const norm = {}
    for (const k of Object.keys(tmp)) norm[k] = (tmp[k] / sum) * 100
    out[dim] = norm
  }
  return out
}

/** 解析权重配置：v3 直接用；旧版配置（v2 文档口径）一律回落默认 v3 */
function resolveTemplates(cfg) {
  if (!cfg || typeof cfg !== 'object' || cfg.version !== 3 || !cfg.positions) return defaultConfig()
  const scale = Number(cfg.scale) > 0 ? Number(cfg.scale) : DEFAULT_SCALE
  const out = { version: 3, scale, positions: {} }
  for (const pos of [...POSITIONS, DEFAULT_POSITION]) {
    const src = cfg.positions[pos] || {}
    out.positions[pos] = {
      dim: normalizeDim(src.dim || DIM_WEIGHTS[pos]),
      sub: normalizeSub(src.sub || SUB_WEIGHTS[pos])
    }
  }
  return out
}

function valueOf(p, key) {
  const map = {
    damageRatio: p.damage_ratio,
    damagePerMin: p.damage_per_min,
    damageConversion: p.damage_conversion,
    tankRatio: p.tank_ratio,
    tankConversion: p.tank_conversion,
    damageTankRatio: p.damage_tank_ratio,
    goldPerMin: p.gold_per_min,
    goldRatio: p.gold_ratio,
    economyRate: p.economy_rate,
    kda: p.kda_factor,
    participation: p.participation,
    killParticipation: p.kill_participation,
    assistRatio: p.assist_ratio,
    deathCost: p.death_cost,
    wardPerMin: p.ward_per_min,
    visionGold: p.vision_gold
  }
  return map[key] == null ? null : map[key]
}

let championClassFn = null
function setChampionClassResolver(fn) {
  championClassFn = fn
}

function heroClassOf(name) {
  if (!championClassFn || !name) return null
  try {
    return championClassFn(name)
  } catch (e) {
    return null
  }
}

/** 生成 3~5 个标签 */
function buildTags(p, detail, peers, scale = 1) {
  const tags = []
  const add = (t) => {
    if (t && !tags.includes(t) && tags.length < 5) tags.push(t)
  }
  const dims = (detail && detail.dims) || {}
  const ds = (k) => (dims[k] && dims[k].score != null ? dims[k].score : null)
  const avg = (key) => {
    const vals = (peers || []).map((x) => valueOf(x, key)).filter((v) => v != null && isFinite(v))
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  }

  if (ds('damage') != null && ds('damage') >= 8.5) add('输出核心')
  if (ds('damage') != null && ds('damage') <= 4) add('输出乏力')
  if (ds('combat') != null && ds('combat') >= 8.5) add('团战发动机')
  if (ds('vision') != null && ds('vision') >= 8.5) add('视野布控')
  if (ds('vision') != null && ds('vision') <= 4 && ['打野', '辅助'].includes(p.position)) add('视野欠账')
  const tankTh = thresholdsOf('tankRatio', p.position || '', scale) || [99]
  if (p.tank_ratio != null && p.tank_ratio >= tankTh[0]) add('前排顶住')
  if (p.economy_rate != null) {
    if (p.economy_rate >= 1.1) add('经济兑现超额')
    else if (p.economy_rate < 0.85) add('经济兑现不足')
  }
  if (p.kda_factor != null && p.damage_ratio != null) {
    const a = avg('kda')
    const ad = avg('damageRatio')
    if (a && ad != null && p.kda_factor >= a * 1.3 && p.damage_ratio < ad) add('KDA虚高')
  }
  if (p.deaths != null && p.deaths >= 7) add('死亡偏多')
  if (p.assist_ratio != null && p.assist_ratio >= 30) add('助攻贡献大')
  if (p.gold_suspect) add('经济数据待核对')

  const filler = ['表现均衡', '发挥稳定', '无明显短板', '数据中规中矩']
  for (const f of filler) {
    if (tags.length >= 3) break
    add(f)
  }
  return tags.slice(0, 5)
}

// ==================== 优化模型 4.0（v4a） ====================
// 与 3.0 完全独立的实现：9 项指标、五维权重、对位线、缺失维度不计、分位标定。
// 与 3.0 共用基础数据与库结构，切换模型只重算分数。
const V4_VERSION = 'v4a'
const V4_DIM_ORDER = ['output', 'tank', 'combat', 'vision', 'lane']
const V4_DIM_LABELS = {
  output: '输出线',
  tank: '承伤线',
  combat: '作战线',
  vision: '视野线',
  lane: '对位线'
}
const V4_METRIC_LABELS = {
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
const V4_DIM_METRICS = {
  output: ['damageRatio', 'damageConversion'],
  tank: ['tankRatio'],
  combat: ['participation', 'kda', 'deathShare'],
  vision: ['wardPerMin'],
  lane: ['laneGoldDiff', 'laneDamageDiff']
}
const V4_SUB_WEIGHTS = {
  output: { damageRatio: 60, damageConversion: 40 },
  tank: { tankRatio: 100 },
  combat: { participation: 35, kda: 30, deathShare: 35 },
  vision: { wardPerMin: 100 },
  lane: { laneGoldDiff: 60, laneDamageDiff: 40 }
}
const V4_DIM_WEIGHTS = {
  上单: { output: 25, tank: 15, combat: 35, vision: 5, lane: 20 },
  打野: { output: 25, tank: 15, combat: 40, vision: 10, lane: 10 },
  中单: { output: 35, tank: 5, combat: 35, vision: 5, lane: 20 },
  ADC: { output: 35, tank: 0, combat: 40, vision: 5, lane: 20 },
  辅助: { output: 10, tank: 10, combat: 45, vision: 30, lane: 5 },
  [DEFAULT_POSITION]: { output: 30, tank: 10, combat: 45, vision: 15, lane: 0 }
}
// 默认阈值：S / A / B / C 四条线（死亡占比为反向，S 线最小）
const V4_THRESHOLDS = {
  damageRatio: {
    上单: [29.0, 25.5, 22.0, 18.0],
    打野: [24.0, 19.0, 14.5, 11.5],
    中单: [30.5, 25.0, 21.5, 18.5],
    ADC: [30.5, 25.0, 21.5, 15.5],
    辅助: [16.0, 10.5, 7.5, 5.5]
  },
  damageConversion: {
    上单: [2.35, 2.05, 1.8, 1.45],
    打野: [1.75, 1.4, 1.2, 0.95],
    中单: [2.4, 2.1, 1.75, 1.3],
    ADC: [2.05, 1.8, 1.5, 1.1],
    辅助: [1.6, 1.25, 1.0, 0.65]
  },
  tankRatio: {
    上单: [30.0, 26.5, 23.5, 19.0],
    打野: [27.0, 24.5, 22.5, 19.5],
    中单: [22.5, 20.0, 17.5, 15.5],
    ADC: [20.5, 18.0, 16.0, 14.0],
    辅助: [18.5, 15.5, 13.5, 11.0]
  },
  participation: {
    上单: [54.5, 48.0, 41.5, 30.0],
    打野: [70.0, 60.5, 54.5, 38.0],
    中单: [64.0, 58.0, 50.5, 36.5],
    ADC: [62.5, 52.5, 45.5, 34.0],
    辅助: [70.0, 62.5, 50.0, 39.0]
  },
  kda: {
    上单: [3.25, 2.2, 1.8, 1.25],
    打野: [5.3, 3.65, 2.4, 1.5],
    中单: [6.0, 3.6, 2.4, 1.1],
    ADC: [5.6, 3.0, 1.95, 0.9],
    辅助: [6.9, 3.9, 2.65, 1.35]
  },
  deathShare: {
    上单: [14.5, 18.0, 25.0, 29.5],
    打野: [12.5, 17.5, 21.0, 25.0],
    中单: [12.0, 17.0, 21.5, 28.0],
    ADC: [13.0, 18.5, 21.5, 27.0],
    辅助: [12.0, 16.5, 19.5, 25.0]
  },
  wardPerMin: {
    上单: [0.4, 0.36, 0.32, 0.25],
    打野: [0.24, 0.17, 0.13, 0.08],
    中单: [0.36, 0.24, 0.17, 0.11],
    ADC: [0.4, 0.35, 0.32, 0.27],
    辅助: [1.42, 1.2, 1.13, 0.97]
  },
  laneGoldDiff: {
    上单: [5.5, 1.5, -1.5, -5.5],
    打野: [5.7, 3.1, -3.1, -5.7],
    中单: [6.2, 1.6, -1.6, -6.2],
    ADC: [6.4, 1.6, -1.6, -6.4],
    辅助: [5.3, 1.2, -1.2, -5.3]
  },
  laneDamageDiff: {
    上单: [11.0, 3.7, -3.7, -11.0],
    打野: [10.8, 2.0, -2.0, -10.8],
    中单: [11.1, 3.2, -3.2, -11.1],
    ADC: [13.7, 2.5, -2.5, -13.7],
    辅助: [16.1, 5.0, -5.0, -16.1]
  }
}
const V4_METRIC_KEYS = Object.keys(V4_METRIC_LABELS)
const V4_TARGET = 6.5
const V4_TARGET_SD = 1.5
const V4_K_MIN = 0.65
const V4_K_MAX = 1.0
const V4_CALIB_PCTS = [0.82, 0.6, 0.4, 0.18]
const V4_BLEND_N = 20
const V4_MIN_SAMPLES = 8

let ACTIVE_V4_CALIB = null
function setV4Calibration(calib) {
  ACTIVE_V4_CALIB = calib && calib.metrics ? calib : null
  return ACTIVE_V4_CALIB
}
function getV4Calibration() {
  return ACTIVE_V4_CALIB
}

/** 未分路的默认线：五个位置的算术平均 */
function v4DefaultLines(key, position) {
  const t = V4_THRESHOLDS[key]
  if (!t) return null
  if (t[position]) return t[position].slice()
  const vals = POSITIONS.map((p) => t[p]).filter(Boolean)
  if (!vals.length) return null
  const out = [0, 1, 2, 3].map((i) => vals.reduce((s, v) => s + v[i], 0) / vals.length)
  return out
}

function v4ThresholdsOf(key, position, calib = ACTIVE_V4_CALIB) {
  const pos = position || DEFAULT_POSITION
  if (calib && calib.metrics && calib.metrics[key] && calib.metrics[key][pos]) {
    const v = calib.metrics[key][pos]
    if (Array.isArray(v) && v.length === 4) return v.map(Number)
  }
  return v4DefaultLines(key, pos)
}

/** 四档换分（与 3.0 同一函数），相邻线相等时强制拉开 5% 档距 */
function v4Ladder(value, lines) {
  if (value == null || !isFinite(value) || !lines) return null
  let [S, A, B, C] = lines.map(Number)
  const span = Math.abs(S - C) || Math.abs(S - A) || 1
  const gap = span * 0.05
  if (!isFinite(S) || !isFinite(A) || !isFinite(B) || !isFinite(C)) return null
  if (Math.abs(S - A) < 1e-9) A = S - gap
  if (Math.abs(A - B) < 1e-9) B = A - gap
  if (Math.abs(B - C) < 1e-9) C = B - gap
  let score
  if (value >= S) score = 9 + (value - S) / (S - A)
  else if (value >= A) score = 7 + (2 * (value - A)) / (S - A)
  else if (value >= B) score = 5 + (2 * (value - B)) / (A - B)
  else if (value >= C) score = 3 + (2 * (value - C)) / (B - C)
  else {
    const floor = C - (B - C)
    score = 3 * ((value - floor) / (C - floor))
  }
  return clamp(score, 0, 10)
}

function scoreV4Indicator(value, key, position, calib = ACTIVE_V4_CALIB) {
  const lines = v4ThresholdsOf(key, position, calib)
  if (!lines) return null
  if (key === 'deathShare') {
    return v4Ladder(-value, lines.map((v) => -v))
  }
  return v4Ladder(value, lines)
}

function valueOfV4(p, key) {
  const map = {
    damageRatio: p.damage_ratio,
    damageConversion: p.damage_conversion,
    tankRatio: p.tank_ratio,
    participation: p.participation,
    kda: p.kda_factor,
    deathShare: p.death_share,
    wardPerMin: p.ward_per_min,
    laneGoldDiff: p.lane_gold_diff,
    laneDamageDiff: p.lane_damage_diff
  }
  return map[key] == null ? null : map[key]
}

/** v4 标签：全部按单项分判定，最多 4 个 */
function buildTagsV4(p, items, heroClass) {
  const sc = (k) => (items[k] == null ? null : items[k])
  const pos = p.position || DEFAULT_POSITION
  const isSupport = pos === '辅助'
  const list = []
  const add = (t) => {
    if (t && !list.includes(t) && list.length < 4) list.push(t)
  }
  if (sc('damageRatio') != null && sc('damageRatio') >= 9) add('输出核心')
  if (sc('damageRatio') != null && sc('damageRatio') <= 3 && !isSupport) add('输出乏力')
  if (sc('participation') != null && sc('participation') >= 9) add('团战发动机')
  if (sc('participation') != null && sc('participation') <= 3) add('游离团战')
  if (
    sc('tankRatio') != null &&
    sc('tankRatio') >= 9 &&
    sc('deathShare') != null &&
    sc('deathShare') >= 4 &&
    (['上单', '打野', '辅助'].includes(pos) || heroClass === 'tank')
  )
    add('前排顶住')
  if (sc('wardPerMin') != null && sc('wardPerMin') >= 9) add('视野布控')
  if (sc('wardPerMin') != null && sc('wardPerMin') <= 3 && ['打野', '辅助'].includes(pos)) add('视野欠账')
  if (sc('laneGoldDiff') != null && sc('laneGoldDiff') >= 9 && !isSupport) add('对线压制')
  if (sc('laneGoldDiff') != null && sc('laneGoldDiff') <= 3 && !isSupport) add('对线被压')
  if (sc('damageConversion') != null && sc('damageConversion') >= 9 && !isSupport) add('经济兑现超额')
  if (sc('damageConversion') != null && sc('damageConversion') <= 3 && !isSupport) add('经济兑现不足')
  if (sc('deathShare') != null && sc('deathShare') <= 3 && Number(p.deaths) >= 6) add('死亡偏多')
  if (sc('deathShare') != null && sc('deathShare') >= 9 && sc('participation') != null && sc('participation') >= 5)
    add('生存出色')
  if (
    sc('kda') != null &&
    sc('kda') >= 8 &&
    sc('damageRatio') != null &&
    sc('damageRatio') <= 4 &&
    sc('participation') != null &&
    sc('participation') <= 5 &&
    !isSupport
  )
    add('KDA虚高')
  if (p.data_check) add('数据待核对')
  if (!list.length) {
    const filler = ['表现均衡', '发挥稳定', '中规中矩']
    const seed = (Number(p.kills) * 7 + Number(p.assists) * 3 + Number(p.deaths) * 5) % filler.length
    list.push(filler[seed])
  }
  return list
}

/** 五维权重（含英雄定位挪动）：坦克 输出−10/承伤+10；刺客 承伤转输出，最多 10 */
function v4DimWeightsFor(position, heroClass) {
  const base = V4_DIM_WEIGHTS[position] || V4_DIM_WEIGHTS[DEFAULT_POSITION]
  const w = { ...base }
  if (heroClass === 'tank') {
    const move = Math.min(10, w.output)
    w.output -= move
    w.tank += move
  } else if (heroClass === 'assassin') {
    const move = Math.min(10, w.tank)
    w.tank -= move
    w.output += move
  }
  return w
}

/**
 * 优化模型 4.0 单局打分
 * @param {Array} players 含 team/is_win/position/champion/击杀死亡助攻/经济/伤害/承伤/插眼/参团率
 * @param {Object} weightsCfg 保留参数位（v4 权重用常量，界面权重不影响）
 * @param {Object} opts { duration, calibK: { mean, k, target, win_delta }, teamKills: { blue, red } }
 */
function computeV4MatchMetrics(players, weightsCfg = null, opts = {}) {
  const duration = Number(opts.duration) > 0 ? Number(opts.duration) : null
  const cal = opts.calibK && typeof opts.calibK === 'object' ? opts.calibK : null
  const winDelta =
    cal && cal.win_delta != null ? clamp(Number(cal.win_delta), 0, 0.15) : clamp(Number(getWinMod().delta) || 0.04, 0, 0.15)

  const goldOk = (v) =>
    v != null &&
    Number(v) >= 2000 &&
    Number(v) <= 60000 &&
    (!duration || (Number(v) / duration >= 150 && Number(v) / duration <= 900))
  const dmgOk = (v) => v != null && (!duration || (Number(v) / duration >= 30 && Number(v) / duration <= 3500))
  const tankOk = (v) => v != null && (!duration || (Number(v) / duration >= 80 && Number(v) / duration <= 3500))

  const team = {}
  for (const p of players) {
    const t = p.team || (p.is_win ? 'blue' : 'red')
    p.team = t
    p._goldOk = goldOk(p.gold)
    p._dmgOk = dmgOk(p.damage)
    p._tankOk = tankOk(p.damage_taken)
    team[t] = team[t] || { damage: 0, tank: 0, gold: 0, kills: 0, deaths: 0, assists: 0, members: [] }
    team[t].members.push(p)
    if (p._dmgOk) team[t].damage += Number(p.damage)
    if (p._tankOk) team[t].tank += Number(p.damage_taken)
    if (p._goldOk) team[t].gold += Number(p.gold)
    team[t].kills += Number(p.kills) || 0
    team[t].deaths += Number(p.deaths) || 0
    team[t].assists += Number(p.assists) || 0
  }
  // 击杀总数核对（能拿到比分栏数据时）
  const teamKills = opts.teamKills || null

  // 先按队伍统计位置人数，用于找对位
  const posCount = {}
  for (const p of players) {
    const t = p.team
    const pos = p.position || DEFAULT_POSITION
    posCount[t] = posCount[t] || {}
    posCount[t][pos] = (posCount[t][pos] || 0) + 1
  }

  for (const p of players) {
    const t = team[p.team]
    const kills = Number(p.kills) || 0
    const deaths = Number(p.deaths) || 0
    const assists = Number(p.assists) || 0
    const pos = p.position || DEFAULT_POSITION
    let bad = !p._goldOk || !p._dmgOk || !p._tankOk

    const gold = p._goldOk ? Number(p.gold) : null
    const dmg = p._dmgOk ? Number(p.damage) : null
    const tank = p._tankOk ? Number(p.damage_taken) : null

    p.gold_suspect = p.gold != null && !p._goldOk
    p.damage_ratio = dmg != null && t.damage > 0 ? round((dmg / t.damage) * 100, 2) : null
    p.tank_ratio = tank != null && t.tank > 0 ? round((tank / t.tank) * 100, 2) : null
    p.damage_conversion = dmg != null && gold ? round(dmg / gold, 3) : null
    p.kda_factor = round((kills + assists) / Math.max(deaths, 1), 2)
    p.participation =
      p.participation != null && isFinite(Number(p.participation))
        ? Number(p.participation)
        : t.kills > 0
          ? round(((kills + assists) / t.kills) * 100, 1)
          : null
    p.death_share = t.deaths > 0 ? round((deaths / t.deaths) * 100, 2) : null
    p.ward_per_min = p.ward != null && duration ? round(Number(p.ward) / duration, 2) : null
    // 4.0 不再计算这些旧指标，显式置空：库里仍有这些列，写库时不能是 undefined
    p.tank_conversion = null
    p.gold_ratio = null
    p.damage_per_min = null
    p.gold_per_min = null
    p.damage_tank_ratio = null
    p.economy_rate = null
    p.kill_participation = null
    p.death_cost = null
    p.vision_gold = null
    p.assist_ratio = null

    // 对位：己方该位置恰好 1 人、对方恰好 1 人、位置不是未分路、双方经济/伤害有效
    p.lane_gold_diff = null
    p.lane_damage_diff = null
    if (pos !== DEFAULT_POSITION && posCount[p.team][pos] === 1) {
      const otherTeam = Object.keys(team).find((x) => x !== p.team)
      const oppList = (team[otherTeam] && team[otherTeam].members.filter((x) => (x.position || DEFAULT_POSITION) === pos)) || []
      if (oppList.length === 1) {
        const opp = oppList[0]
        if (gold != null && opp._goldOk && gold + Number(opp.gold) > 0) {
          p.lane_gold_diff = round((gold / (gold + Number(opp.gold))) * 100 - 50, 2)
        }
        if (dmg != null && opp._dmgOk && dmg + Number(opp.damage) > 0) {
          p.lane_damage_diff = round((dmg / (dmg + Number(opp.damage))) * 100 - 50, 2)
        }
      }
    }

    if (teamKills && teamKills[p.team] != null && Number(teamKills[p.team]) !== t.kills) bad = true
    p.data_check = !!bad
  }

  const groups = {}
  for (const p of players) {
    const key = p.position || DEFAULT_POSITION
    groups[key] = groups[key] || []
    groups[key].push(p)
  }

  for (const p of players) {
    const position = p.position || DEFAULT_POSITION
    const heroClass = heroClassOf(p.champion_name)
    const dimWeights = v4DimWeightsFor(position, heroClass)

    const dims = {}
    const scoreMap = {}
    let baseSum = 0
    let baseW = 0
    for (const dim of V4_DIM_ORDER) {
      const sub = V4_SUB_WEIGHTS[dim]
      const items = []
      let sum = 0
      let wsum = 0
      let totalW = 0
      for (const key of V4_DIM_METRICS[dim]) {
        const w = Number(sub[key]) || 0
        if (!w) continue
        totalW += w
        const raw = valueOfV4(p, key)
        const sc = raw == null ? null : scoreV4Indicator(raw, key, position)
        items.push({
          key,
          label: V4_METRIC_LABELS[key] || key,
          raw: round(raw, 4),
          score: sc == null ? null : round(sc, 2),
          weight: round(w, 1)
        })
        if (sc != null) {
          scoreMap[key] = sc
          sum += sc * w
          wsum += w
        }
      }
      const weight = Number(dimWeights[dim]) || 0
      const missing = !(wsum > 0 && totalW > 0 && wsum >= totalW * 0.5) || weight <= 0
      dims[dim] = {
        label: V4_DIM_LABELS[dim],
        score: missing ? null : round(sum / wsum, 2),
        weight: round(weight, 1),
        coverage: round(totalW > 0 ? (wsum / totalW) * 100 : 0, 0),
        missing,
        items
      }
      if (!missing) {
        baseSum += (sum / wsum) * weight
        baseW += weight
      }
    }

    const base = baseW > 0 ? baseSum / baseW : null
    const winMod = p.is_win || p.team === 'blue' ? 1 + winDelta : 1 - winDelta
    const rawFinal = base == null ? null : base * winMod
    const calMean = cal && cal.mean && isFinite(cal.mean[position]) ? Number(cal.mean[position]) : null
    const posK = cal && cal.k && Number(cal.k[position]) > 0 ? Number(cal.k[position]) : 1
    const calTarget =
      cal && cal.targetByPos && Number(cal.targetByPos[position]) > 0
        ? Number(cal.targetByPos[position])
        : cal && Number(cal.target) > 0
          ? Number(cal.target)
          : V4_TARGET
    const standard = calMean == null ? rawFinal : calTarget + (rawFinal - calMean) * posK
    const final = standard == null ? null : clamp(round(standard, 1), 0, 10)
    const grade = gradeOf(final)

    p.comprehensive_score = final
    p.score_u = standard == null ? null : round(standard, 3)
    p.grade = grade.letter
    p.grade_label = grade.label
    p.tags = buildTagsV4(p, scoreMap, heroClass)
    p.score_detail = {
      v: 4,
      version: V4_VERSION,
      position,
      base: round(base, 2),
      raw: rawFinal == null ? null : round(rawFinal, 2),
      u: p.score_u,
      posK: round(posK, 3),
      posMean: calMean == null ? null : round(calMean, 2),
      target: calTarget,
      score: final,
      grade: grade.letter,
      gradeLabel: grade.label,
      winDelta,
      mods: { win: round(winMod, 3), heroClass: heroClass || null },
      dims
    }
  }

  // 本局排名：用未截断的 u，显示分只做展示
  const sorted = [...players].sort((a, b) => (b.score_u == null ? -1e9 : b.score_u) - (a.score_u == null ? -1e9 : a.score_u))
  sorted.forEach((p, i) => {
    p.match_rank = i + 1
  })
  // 胜负方各一个 MVP（只写进本模型的结果，不动原始 is_mvp）
  const sides = {}
  for (const p of players) {
    if (p.score_u == null) continue
    const key = p.is_win || p.team === 'blue' ? 'win' : 'lose'
    if (!sides[key] || p.score_u > sides[key].score_u) sides[key] = p
  }
  for (const key of Object.keys(sides)) {
    sides[key].mvp_side = key
    if (sides[key].score_detail) sides[key].score_detail.mvp = true
  }

  return players
}

/**
 * v4 标定：分位点 P82/P60/P40/P18 + n÷(n+20) 混合，对位线强制对称
 * @param {Array} rows [{ position, damageRatio, damageConversion, ... }]
 */
function buildV4Calibration(rows) {
  const metrics = {}
  for (const key of V4_METRIC_KEYS) metrics[key] = {}
  const positions = [...POSITIONS, DEFAULT_POSITION]
  const grouped = {}
  for (const r of rows || []) {
    const pos = r.position || DEFAULT_POSITION
    ;(grouped[pos] = grouped[pos] || []).push(r)
  }
  const samples = {}
  const skipped = []
  for (const pos of positions) {
    const list = grouped[pos] || []
    samples[pos] = list.length
    for (const key of V4_METRIC_KEYS) {
      const def = v4DefaultLines(key, pos)
      metrics[key][pos] = def ? def.map((v) => round(v, 3)) : null
      if (list.length < V4_MIN_SAMPLES) continue
      const vals = list.map((r) => r[key]).filter((v) => v != null && isFinite(v)).map(Number)
      if (vals.length < V4_MIN_SAMPLES) {
        skipped.push(`${pos}·${V4_METRIC_LABELS[key]}`)
        continue
      }
      vals.sort((a, b) => a - b)
      const pct = V4_CALIB_PCTS.map((q) => percentile(vals, q))
      const obs = key === 'deathShare' ? [pct[3], pct[2], pct[1], pct[0]] : pct
      const w = vals.length / (vals.length + V4_BLEND_N)
      metrics[key][pos] = def.map((d, i) => round(d + w * (obs[i] - d), 3))
    }
  }
  // 对位线强制对称：±(S 与 |C| 均值) 为外线，±(A 与 |B| 均值) 为内线
  for (const key of ['laneGoldDiff', 'laneDamageDiff']) {
    for (const pos of positions) {
      const l = metrics[key][pos]
      if (!l) continue
      const outer = (l[0] + Math.abs(l[3])) / 2
      const inner = (l[1] + Math.abs(l[2])) / 2
      metrics[key][pos] = [round(outer, 3), round(inner, 3), round(-inner, 3), round(-outer, 3)]
    }
  }
  return {
    version: V4_VERSION,
    method: 'quantile-blend',
    pcts: V4_CALIB_PCTS,
    blend_n: V4_BLEND_N,
    min_samples: V4_MIN_SAMPLES,
    metrics,
    samples,
    skipped
  }
}

/**
 * 评分模型注册表
 * 每个模型只负责「同一份基础数据（击杀/经济/伤害/承伤/插眼…）→ 分数」这一段，
 * 基础数据、指标派生、数据库结构完全共用，切换模型只是换一套打分口径。
 * 新增模型：在 MODELS 里加一条，不写 compute 就沿用默认实现，写了自己实现即可。
 */
const MODELS = {
  default: {
    id: 'default',
    label: '默认模型',
    version: '3.0',
    desc: '位置公平校准：四维加权 + 本库温和标定 + 位置内重标，保留部分旧版位置差距',
    compute: null
  },
  optimized: {
    id: 'optimized',
    label: '优化模型',
    version: '4.0',
    desc: '9 项独立指标：输出/承伤/作战/视野/对位五维，阈值取本库分位点，缺失维度不计',
    compute: computeV4MatchMetrics
  }
}
let ACTIVE_MODEL_ID = 'default'

function setModel(id) {
  if (id && MODELS[id]) ACTIVE_MODEL_ID = id
  return ACTIVE_MODEL_ID
}

function currentModelId() {
  return ACTIVE_MODEL_ID
}

function currentModel() {
  return MODELS[ACTIVE_MODEL_ID] || MODELS.default
}

/** 给界面用的模型清单（去掉函数，避免 IPC 序列化问题） */
function listModels() {
  return Object.values(MODELS).map((m) => ({
    id: m.id,
    label: m.label,
    version: m.version,
    desc: m.desc,
    active: m.id === ACTIVE_MODEL_ID
  }))
}

/**
 * 按当前模型算分：默认模型走 computeDefaultMatchMetrics，其他模型可以自己实现
 */
function computeMatchMetrics(players, weightsCfg = null, opts = {}) {
  const m = currentModel()
  if (typeof m.compute === 'function') return m.compute(players, weightsCfg, opts)
  return computeDefaultMatchMetrics(players, weightsCfg, opts)
}

/**
 * 计算单局全部指标、评分、评级、标签、本局排名（默认模型实现）
 * @param {Array} players [{ team, position, champion_name, kills, deaths, assists, gold, damage, damage_taken, participation, ward }]
 * @param {Object} weightsCfg 权重配置（v3；旧格式自动回落默认）
 * @param {Object} opts { duration: 分钟, calibK: { 位置: 校准系数 } }
 */
function computeDefaultMatchMetrics(players, weightsCfg = null, opts = {}) {
  const cfg = resolveTemplates(weightsCfg)
  const duration = Number(opts.duration) > 0 ? Number(opts.duration) : null

  // 经济合理性：正常一局每人至少 2k（15 分钟碾压也有 6k+），最多 6 万
  // 识别错了（比如把 16,0xx 读成 16）会让伤转率 / 承伤转化率放大几百倍，这里直接判为缺失
  const goldOk = (v) => v != null && Number(v) >= 2000 && Number(v) <= 60000

  const team = {}
  for (const p of players) {
    const t = p.team || (p.is_win ? 'blue' : 'red')
    p.team = t
    team[t] = team[t] || { damage: 0, tank: 0, gold: 0, kills: 0, assists: 0 }
    team[t].damage += p.damage || 0
    team[t].tank += p.damage_taken || 0
    team[t].gold += goldOk(p.gold) ? Number(p.gold) : 0
    team[t].kills += p.kills || 0
    team[t].assists += p.assists || 0
  }

  for (const p of players) {
    const t = team[p.team]
    const kills = p.kills || 0
    const deaths = p.deaths || 0
    const assists = p.assists || 0

    // 原始值保留（详情里能看到 16 这种明显错的数），但派生指标一律按缺失处理
    p.gold_suspect = p.gold != null && !goldOk(p.gold)
    const gold = goldOk(p.gold) ? Number(p.gold) : null

    p.damage_ratio = p.damage != null && t.damage > 0 ? round((p.damage / t.damage) * 100, 2) : null
    p.tank_ratio = p.damage_taken != null && t.tank > 0 ? round((p.damage_taken / t.tank) * 100, 2) : null
    p.gold_ratio = gold != null && t.gold > 0 ? round((gold / t.gold) * 100, 2) : null

    p.damage_conversion = p.damage != null && gold ? round(p.damage / gold, 3) : null
    // 承伤差（V3 口径）：承伤占比 − 经济占比，百分点。
    // 文档原来的「承伤占比 ÷ 经济占比」会因低经济位置（辅助）分母小而虚高，这里改成差值
    p.tank_conversion =
      p.tank_ratio != null && p.gold_ratio != null ? round(p.tank_ratio - p.gold_ratio, 2) : null

    p.damage_per_min = p.damage != null && duration ? round(p.damage / duration, 0) : null
    p.gold_per_min = gold != null && duration ? round(gold / duration, 0) : null

    p.damage_tank_ratio = p.damage != null && p.damage_taken > 0 ? round(p.damage / p.damage_taken, 2) : null

    p.economy_rate =
      p.damage_ratio != null && p.gold_ratio != null && p.gold_ratio > 0
        ? round(p.damage_ratio / p.gold_ratio, 2)
        : null

    p.kda_factor = round((kills + assists) / Math.max(deaths, 1), 2)
    p.kill_participation = t.kills > 0 ? round((kills / t.kills) * 100, 1) : null
    p.assist_ratio = t.assists > 0 ? round((assists / t.assists) * 100, 1) : null
    // 参团率：截图上有就用截图的，没有用 (击杀+助攻)/团队击杀 兜底
    p.participation =
      p.participation != null
        ? p.participation
        : t.kills > 0
          ? round(((kills + assists) / t.kills) * 100, 1)
          : null
    p.death_cost = gold != null ? round(gold / Math.max(deaths, 1), 0) : null

    p.ward_per_min = p.ward != null && duration ? round(p.ward / duration, 2) : null
    p.vision_gold = p.ward != null && gold ? round(p.ward / gold, 5) : null
  }

  // 按位置分组（只用于标签里的同位置对比；评分本身用绝对阈值）
  const groups = {}
  for (const p of players) {
    const key = p.position || DEFAULT_POSITION
    groups[key] = groups[key] || []
    groups[key].push(p)
  }

  for (const p of players) {
    const position = p.position || DEFAULT_POSITION
    const tpl = cfg.positions[position] || cfg.positions[DEFAULT_POSITION]
    const heroClass = heroClassOf(p.champion_name)

    // 英雄定位修正：坦克 → 承伤子权重 ×1.05、输出子权重 ×0.95；刺客反之
    const effectiveSub = {}
    for (const dim of DIM_ORDER) {
      const map = { ...tpl.sub[dim] }
      if (heroClass === 'tank') {
        for (const k of ['damageRatio', 'damagePerMin', 'damageConversion']) if (map[k]) map[k] *= 0.95
        for (const k of ['tankRatio', 'tankConversion', 'damageTankRatio']) if (map[k]) map[k] *= 1.05
      } else if (heroClass === 'assassin') {
        for (const k of ['damageRatio', 'damagePerMin', 'damageConversion']) if (map[k]) map[k] *= 1.05
        for (const k of ['tankRatio', 'tankConversion', 'damageTankRatio']) if (map[k]) map[k] *= 0.95
      }
      const sum = Object.values(map).reduce((s, v) => s + (Number(v) || 0), 0)
      if (sum > 0) for (const k of Object.keys(map)) map[k] = (map[k] / sum) * 100
      effectiveSub[dim] = map
    }

    const dims = {}
    let baseSum = 0
    let baseW = 0
    for (const dim of DIM_ORDER) {
      const weights = effectiveSub[dim]
      const items = []
      let sum = 0
      let wsum = 0
      let totalW = 0
      for (const key of DIM_METRICS[dim]) {
        const w = Number(weights[key]) || 0
        if (!w) continue
        totalW += w
        const raw = valueOf(p, key)
        const sc = scoreIndicator(raw, key, position, cfg.scale)
        items.push({
          key,
          label: METRIC_LABELS[key] || key,
          raw: round(raw, 4),
          score: sc == null ? null : round(sc, 2),
          weight: round(w, 1)
        })
        if (sc != null) {
          sum += sc * w
          wsum += w
        }
      }
      // 该维度有效数据不足一半 → 按中位 5 分，避免缺数据把总分打到底
      let score
      let neutral = false
      if (wsum > 0 && totalW > 0 && wsum >= totalW * 0.5) score = sum / wsum
      else {
        score = 5
        neutral = true
      }
      const weight = Number(tpl.dim[dim]) || 0
      dims[dim] = {
        label: DIM_LABELS[dim],
        score: round(score, 2),
        weight: round(weight, 1),
        coverage: round(totalW > 0 ? (wsum / totalW) * 100 : 0, 0),
        neutral,
        items
      }
      baseSum += score * weight
      baseW += weight
    }

    const base = baseW > 0 ? baseSum / baseW : null
    // 胜负修正：幅度可在「数据管理 → 评分调参」里改（默认 ±8%）
    const winMod = p.is_win || p.team === 'blue' ? ACTIVE_WIN_MOD.win : ACTIVE_WIN_MOD.lose
    const durMod = duration == null ? 1 : duration < 25 ? 0.95 : duration > 40 ? 1.05 : 1
    const heroMod = heroClass === 'tank' ? '坦克' : heroClass === 'assassin' ? '刺客' : '无'
    // 位置校准：把本位置的原始分按「目标均值 + 目标标准差」标准化
    // final = 原始分 + 强度 × [目标分 + (原始分 − 本位置均值) × k − 原始分]
    //   强度 1 = 完全标准化；强度 0 = 不调整。k = 目标标准差 ÷ 本位置标准差
    const cal = opts.calibK && typeof opts.calibK === 'object' ? opts.calibK : null
    const calMean = cal && cal.mean && isFinite(cal.mean[position]) ? Number(cal.mean[position]) : null
    const posK = cal && cal.k && Number(cal.k[position]) > 0 ? Number(cal.k[position]) : 1
    const calTarget =
      cal && cal.targetByPos && Number(cal.targetByPos[position]) > 0
        ? Number(cal.targetByPos[position])
        : cal && Number(cal.target) > 0
          ? Number(cal.target)
          : 7
    const calW = cal && cal.strength != null ? clamp(Number(cal.strength), 0, 1) : 1
    const rawFinal = base == null ? null : base * winMod * durMod
    const standard = calMean == null ? rawFinal : calTarget + (rawFinal - calMean) * posK
    const final =
      rawFinal == null ? null : round(clamp(rawFinal + calW * (standard - rawFinal), 0, 10), 1)
    const grade = gradeOf(final)

    p.comprehensive_score = final
    p.grade = grade.letter
    p.grade_label = grade.label
    p.score_detail = {
      v: 3,
      position,
      scale: cfg.scale,
      base: round(base, 2),
      raw: rawFinal == null ? null : round(rawFinal, 2),
      posK: round(posK, 3),
      posMean: calMean == null ? null : round(calMean, 2),
      posW: round(calW, 2),
      score: final,
      grade: grade.letter,
      gradeLabel: grade.label,
      mods: { win: winMod, duration: durMod, hero: heroMod, heroClass: heroClass || null },
      dims
    }
    p.tags = buildTags(p, p.score_detail, groups[position] || players, cfg.scale)
  }

  const sorted = [...players].sort((a, b) => (b.comprehensive_score || 0) - (a.comprehensive_score || 0))
  sorted.forEach((p, i) => {
    p.match_rank = i + 1
  })

  return players
}

module.exports = {
  computeMatchMetrics,
  setChampionClassResolver,
  gradeOf,
  scoreIndicator,
  thresholdsOf,
  docThresholdsOf,
  buildCalibration,
  setCalibration,
  getCalibration,
  isReverse,
  DEFAULT_TEMPLATES,
  DIM_LABELS,
  DIM_ORDER,
  DIM_METRICS,
  DIM_WEIGHTS,
  SUB_WEIGHTS,
  THRESHOLDS,
  METRIC_LABELS,
  POSITIONS,
  DEFAULT_POSITION,
  CALIB_MIN_SAMPLES,
  WIN_MOD_WIN,
  WIN_MOD_LOSE,
  setWinMod,
  getWinMod,
  MODELS,
  setModel,
  currentModel,
  currentModelId,
  listModels,
  resolveTemplates,
  round,
  // 优化模型 4.0
  V4_VERSION,
  V4_DIM_ORDER,
  V4_DIM_LABELS,
  V4_DIM_METRICS,
  V4_DIM_WEIGHTS,
  V4_SUB_WEIGHTS,
  V4_THRESHOLDS,
  V4_METRIC_LABELS,
  V4_METRIC_KEYS,
  V4_TARGET,
  V4_TARGET_SD,
  V4_K_MIN,
  V4_K_MAX,
  computeV4MatchMetrics,
  buildV4Calibration,
  setV4Calibration,
  getV4Calibration,
  v4ThresholdsOf,
  scoreV4Indicator
}

