// 位置公平方案模拟：对比 现状 v2b 与「方案 F（Fair）」
// 用法：node tools/sim-fair.js <db 路径>
const initSqlJs = require('sql.js')
const fs = require('fs')

const POSITIONS = ['上单', '打野', '中单', 'ADC', '辅助']

// 现状权重（文档 2.0）
const DIM_DOC = {
  上单: { damage: 25, economy: 20, combat: 30, vision: 5 },
  打野: { damage: 25, economy: 20, combat: 35, vision: 15 },
  中单: { damage: 35, economy: 25, combat: 25, vision: 5 },
  ADC: { damage: 35, economy: 25, combat: 25, vision: 5 },
  辅助: { damage: 10, economy: 10, combat: 35, vision: 45 }
}
// 方案 F 权重：视野权重收敛，差额给作战线
const DIM_FAIR = {
  上单: { damage: 30, economy: 20, combat: 40, vision: 10 },
  打野: { damage: 25, economy: 20, combat: 45, vision: 10 },
  中单: { damage: 35, economy: 25, combat: 30, vision: 10 },
  ADC: { damage: 35, economy: 25, combat: 30, vision: 10 },
  辅助: { damage: 10, economy: 10, combat: 50, vision: 30 }
}

const SUB = {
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
  }
}

// 文档阈值（8 个 doc:true 指标）
const DOC_TH = {
  damageConversion: { 上单: [1.3, 1.0, 0.8, 0.6], 打野: [1.4, 1.1, 0.9, 0.7], 中单: [1.7, 1.4, 1.1, 0.8], ADC: [1.8, 1.5, 1.2, 0.9], 辅助: [0.8, 0.6, 0.4, 0.2] },
  tankRatio: { 上单: [30, 25, 20, 15], 打野: [25, 20, 15, 10], 中单: [18, 14, 10, 6], ADC: [15, 12, 9, 6], 辅助: [22, 18, 14, 10] },
  damagePerMin: { 上单: [550, 450, 350, 250], 打野: [500, 400, 300, 200], 中单: [750, 600, 450, 300], ADC: [800, 650, 500, 350], 辅助: [200, 150, 100, 50] },
  economyRate: { 上单: [1.0, 0.8, 0.6, 0.4], 打野: [1.1, 0.9, 0.7, 0.5], 中单: [1.2, 1.0, 0.8, 0.6], ADC: [1.2, 1.0, 0.8, 0.6], 辅助: [0.8, 0.6, 0.4, 0.2] },
  goldPerMin: { 上单: [430, 380, 330, 280], 打野: [420, 370, 320, 270], 中单: [450, 400, 350, 300], ADC: [480, 430, 380, 330], 辅助: [300, 330, 360, 400] },
  kda: { 上单: [5.0, 3.5, 2.0, 1.2], 打野: [5.0, 3.5, 2.0, 1.2], 中单: [6.0, 4.0, 2.5, 1.5], ADC: [6.0, 4.0, 2.5, 1.5], 辅助: [4.0, 3.0, 2.0, 1.0] },
  participation: { 上单: [70, 60, 50, 40], 打野: [80, 70, 60, 50], 中单: [75, 65, 55, 45], ADC: [70, 60, 50, 40], 辅助: [80, 70, 60, 50] },
  wardPerMin: { 上单: [0.30, 0.25, 0.20, 0.15], 打野: [0.60, 0.50, 0.40, 0.30], 中单: [0.30, 0.25, 0.20, 0.15], ADC: [0.25, 0.20, 0.15, 0.10], 辅助: [1.20, 1.00, 0.80, 0.60] }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const round = (v, n = 2) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** n) / 10 ** n)

function scatter(value, b, reverse = false) {
  if (value == null || !isFinite(value)) return null
  const [b0, b1, b2, b3] = b
  if (!reverse) {
    if (value >= b0) return clamp(9 + (value - b0) / Math.max(b0 - b1, 1e-9), 9, 10)
    if (value >= b1) return 7 + (2 * (value - b1)) / Math.max(b0 - b1, 1e-9)
    if (value >= b2) return 5 + (2 * (value - b2)) / Math.max(b1 - b2, 1e-9)
    if (value >= b3) return 3 + (2 * (value - b3)) / Math.max(b2 - b3, 1e-9)
    const floor = b3 - (b2 - b3)
    return clamp((3 * (value - floor)) / Math.max(b3 - floor, 1e-9), 0, 3)
  }
  if (value <= b0) return clamp(9 + (b0 - value) / Math.max(b1 - b0, 1e-9), 9, 10)
  if (value <= b1) return 7 + (2 * (b1 - value)) / Math.max(b1 - b0, 1e-9)
  if (value <= b2) return 5 + (2 * (b2 - value)) / Math.max(b2 - b1, 1e-9)
  if (value <= b3) return 3 + (2 * (b3 - value)) / Math.max(b3 - b2, 1e-9)
  return clamp(3 - (3 * (value - b3)) / Math.max(b3 - b2, 1e-9), 0, 3)
}

function pct(sorted, p) {
  if (!sorted.length) return 0
  const i = (sorted.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}

;(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(process.argv[2]))
  const res = db.exec(`SELECT d.match_id, d.player_id, d.position, d.is_win, d.kills, d.deaths, d.assists,
      d.gold, d.damage, d.damage_taken, d.team_participation, d.ward_placed, d.comprehensive_score,
      m.duration, m.match_time, d.champion_name,
      COALESCE(pr.person_name, p.display_name, d.player_id) AS name
    FROM match_details d JOIN matches m ON m.match_id = d.match_id
    LEFT JOIN players p ON p.player_id = d.player_id
    LEFT JOIN persons pr ON pr.person_id = p.person_id`)
  const cols = res[0].columns
  const rows = res[0].values.map((v) => Object.fromEntries(cols.map((c, i) => [c, v[i]])))

  // 队伍合计
  const team = {}
  for (const r of rows) {
    const k = `${r.match_id}|${r.is_win}`
    team[k] = team[k] || { damage: 0, tank: 0, gold: 0, kills: 0, assists: 0 }
    team[k].damage += r.damage || 0
    team[k].tank += r.damage_taken || 0
    team[k].gold += r.gold >= 2000 ? r.gold : 0
    team[k].kills += r.kills || 0
    team[k].assists += r.assists || 0
  }

  for (const r of rows) {
    const t = team[`${r.match_id}|${r.is_win}`]
    const dur = r.duration
    const goldOk = r.gold >= 2000 && r.gold <= 60000
    const g = goldOk ? r.gold : null
    r.damageRatio = t.damage > 0 ? round(((r.damage || 0) / t.damage) * 100, 2) : null
    r.tankRatio = t.tank > 0 ? round(((r.damage_taken || 0) / t.tank) * 100, 2) : null
    r.goldRatio = g != null && t.gold > 0 ? round((g / t.gold) * 100, 2) : null
    r.damagePerMin = dur ? round((r.damage || 0) / dur, 0) : null
    r.damageConversion = g ? round((r.damage || 0) / g, 3) : null
    r.goldPerMin = g != null && dur ? round(g / dur, 0) : null
    r.economyRate = r.damageRatio != null && r.goldRatio > 0 ? round(r.damageRatio / r.goldRatio, 2) : null
    r.kda = round(((r.kills || 0) + (r.assists || 0)) / Math.max(r.deaths || 0, 1), 2)
    r.participation = r.team_participation
    r.killParticipation = t.kills > 0 ? round(((r.kills || 0) / t.kills) * 100, 1) : null
    r.assistRatio = t.assists > 0 ? round(((r.assists || 0) / t.assists) * 100, 1) : null
    r.deathCost = g != null ? round(g / Math.max(r.deaths || 0, 1), 0) : null
    r.wardPerMin = r.ward_placed != null && dur ? round(r.ward_placed / dur, 2) : null
    // 方案 F：承伤转化改用「承伤占比 − 经济占比」的百分点差
    r.tankGap = r.tankRatio != null && r.goldRatio != null ? round(r.tankRatio - r.goldRatio, 2) : null
  }

  // 方案 F：把「分钟插眼 / 承伤差」按同位置分位重新标定（P82/P60/P40/P18）
  const calib = {}
  for (const pos of POSITIONS) {
    const w = rows.filter((r) => r.position === pos && r.wardPerMin != null).map((r) => r.wardPerMin).sort((a, b) => a - b)
    const g2 = rows.filter((r) => r.position === pos && r.tankGap != null).map((r) => r.tankGap).sort((a, b) => a - b)
    calib[pos] = {
      wardPerMin: [pct(w, 0.82), pct(w, 0.6), pct(w, 0.4), pct(w, 0.18)],
      tankGap: [pct(g2, 0.82), pct(g2, 0.6), pct(g2, 0.4), pct(g2, 0.18)]
    }
  }

  const scale = 0.85
  function scoreRow(r, dimW, useFair) {
    const pos = r.position
    const sub = SUB[pos]
    const dims = {}
    let base = 0
    for (const dim of ['damage', 'economy', 'combat', 'vision']) {
      let sum = 0
      let wsum = 0
      for (const [key, w] of Object.entries(sub[dim])) {
        let v = r[key === 'tankConversion' ? 'tankGap' : key]
        let th
        if (useFair && key === 'wardPerMin') th = calib[pos].wardPerMin
        else if (useFair && key === 'tankConversion') th = calib[pos].tankGap
        else th = DOC_TH[key] ? DOC_TH[key][pos].map((x) => x * scale) : null
        if (!th || v == null) continue
        const reverse = key === 'goldPerMin' && pos === '辅助'
        const s = scatter(v, th, reverse)
        if (s == null) continue
        sum += s * w
        wsum += w
      }
      const ds = wsum > 0 ? sum / wsum : null
      dims[dim] = ds
      if (ds != null) base += ds * dimW[pos][dim] / 100
    }
    // 动态修正：胜负 + 时长
    let mod = r.is_win ? 1.05 : 0.95
    if (r.duration && r.duration < 25) mod *= 0.95
    if (r.duration && r.duration > 40) mod *= 1.05
    return { base, score: clamp(base * mod, 0, 10), dims }
  }

  for (const r of rows) {
    r.s0 = r.comprehensive_score
    const a = scoreRow(r, DIM_DOC, false)
    r.s1 = a.score
    const b = scoreRow(r, DIM_FAIR, true)
    r.s2 = b.score
    r.dims2 = b.dims
  }

  // 位置内标准化（方案 F 最后一步）：均值 7.0、标准差 1.2
  const stat = {}
  for (const pos of POSITIONS) {
    const v = rows.filter((r) => r.position === pos).map((r) => r.s2)
    const m = v.reduce((a, b) => a + b, 0) / v.length
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1
    stat[pos] = { m, sd, n: v.length }
  }
  for (const r of rows) {
    const s = stat[r.position]
    r.s3 = clamp(7.0 + ((r.s2 - s.m) / s.sd) * 1.2, 0, 10)
  }

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length
  console.log('== 各位置均分（每场 10 人）')
  console.log('位置  样本  现状v2b  仅修口径+权重(s2)  再位置标准化(s3)')
  for (const pos of POSITIONS) {
    const g = rows.filter((r) => r.position === pos)
    console.log(
      pos.padEnd(4),
      String(g.length).padStart(4),
      mean(g.map((r) => r.s0)).toFixed(2).padStart(8),
      mean(g.map((r) => r.s1)).toFixed(2).padStart(16),
      mean(g.map((r) => r.s3)).toFixed(2).padStart(18)
    )
  }
  console.log('全部', String(rows.length).padStart(4), mean(rows.map((r) => r.s0)).toFixed(2).padStart(8), mean(rows.map((r) => r.s1)).toFixed(2).padStart(16), mean(rows.map((r) => r.s3)).toFixed(2).padStart(18))

  // 赛季/选手聚合排名
  const agg = {}
  for (const r of rows) {
    agg[r.name] = agg[r.name] || { name: r.name, n: 0, s0: 0, s2: 0, s3: 0, pos: {} }
    const a = agg[r.name]
    a.n++
    a.s0 += r.s0 || 0
    a.s2 += r.s2
    a.s3 += r.s3
    a.pos[r.position] = (a.pos[r.position] || 0) + 1
  }
  const list = Object.values(agg)
    .filter((a) => a.n >= 4)
    .map((a) => ({ name: a.name, n: a.n, s0: a.s0 / a.n, s2: a.s2 / a.n, s3: a.s3 / a.n, pos: Object.entries(a.pos).sort((x, y) => y[1] - x[1])[0][0] }))
  const rank = (key) => [...list].sort((a, b) => b[key] - a[key]).map((x, i) => ({ ...x, r: i + 1 }))
  const r0 = rank('s0')
  const r3 = rank('s3')
  const byName = (arr, n) => arr.find((x) => x.name === n)
  console.log("\n== 选手排名（>=4 场）")
  console.log("名次  选手        场次  主位置  现状分(名次)   方案F分(名次)")
  const names = [...new Set([...r0.slice(0, 8).map(x=>x.name), ...r3.slice(0, 8).map(x=>x.name), "皮克斯", "天堂"])]
  const rowsOut = names.map(n => ({ n, a: byName(r0, n), b: byName(r3, n) })).filter(x => x.a || x.b)
  rowsOut.sort((x, y) => (x.b?.r ?? 99) - (y.b?.r ?? 99))
  for (const it of rowsOut) {
    const a = it.a, b = it.b
    console.log(String(a ? a.r : "-").padStart(3), (it.n).padEnd(10), String((a||b).n).padStart(4), ((a||b).pos).padEnd(6),
      a ? (a.s0.toFixed(2) + " (" + a.r + ")").padStart(12) : "     -     ",
      b ? (b.s3.toFixed(2) + " (" + b.r + ")").padStart(14) : "")
  }
})()

