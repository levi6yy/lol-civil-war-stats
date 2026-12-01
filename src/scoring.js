// 评分 3.0 的前端镜像（与 electron/metrics.js 保持同一套口径）
// 只放界面需要的：维度名、子指标名、默认权重、评级换算

export const DIM_LABELS = {
  damage: '伤害线',
  economy: '经济线',
  combat: '作战线',
  vision: '视野线'
}

export const DIM_ORDER = ['damage', 'economy', 'combat', 'vision']

export const METRIC_LABELS = {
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

export const POSITIONS = ['上单', '打野', '中单', 'ADC', '辅助', '未分路']

export const DIM_WEIGHTS = {
  上单: { damage: 30, economy: 20, combat: 40, vision: 10 },
  打野: { damage: 25, economy: 20, combat: 45, vision: 10 },
  中单: { damage: 40, economy: 30, combat: 25, vision: 5 },
  ADC: { damage: 40, economy: 30, combat: 25, vision: 5 },
  辅助: { damage: 10, economy: 10, combat: 50, vision: 30 },
  未分路: { damage: 33, economy: 24, combat: 35, vision: 8 }
}

export const SUB_WEIGHTS = {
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

// 各维度包含哪些子指标（与后端 DIM_METRICS 一致）
export const DIM_METRICS = {
  damage: ['damageRatio', 'damagePerMin', 'damageConversion', 'tankRatio', 'tankConversion', 'damageTankRatio'],
  economy: ['goldPerMin', 'goldRatio', 'economyRate'],
  combat: ['kda', 'participation', 'killParticipation', 'assistRatio', 'deathCost'],
  vision: ['wardPerMin']
}

export const GRADES = [
  { min: 8.5, letter: 'S', label: '统治级', color: '#ff7a45' },
  { min: 7.0, letter: 'A', label: '优秀', color: '#ffd166' },
  { min: 5.0, letter: 'B', label: '合格', color: '#4fc3f7' },
  { min: 3.0, letter: 'C', label: '不佳', color: '#9aa4b2' },
  { min: -Infinity, letter: 'D', label: '失常', color: '#8b95a5' }
]

export function gradeOf(score) {
  if (score == null || !isFinite(score)) return { letter: '—', label: '无数据', color: '#8b95a5' }
  return GRADES.find((g) => score >= g.min)
}

/** 阈值口径：仅当某位置样本不足、回落文档线时才生效 */
export const SCORE_SCALES = [
  { value: 0.85, label: '文档线×0.85（兜底）' },
  { value: 1, label: '职业赛事标准（×1.0）' }
]

export const DEFAULT_SCALE = 0.85

/** 默认 v3 权重配置 */
export function defaultWeightsConfig() {
  const positions = {}
  for (const pos of POSITIONS) {
    positions[pos] = {
      dim: { ...DIM_WEIGHTS[pos] },
      sub: JSON.parse(JSON.stringify(SUB_WEIGHTS[pos]))
    }
  }
  return { version: 3, scale: DEFAULT_SCALE, positions }
}

