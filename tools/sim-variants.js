// 评分 3.0 校准强度对比：在原始备份上只读试算，找出「位置对齐」与「排名别乱跳」的平衡点
// 用法：node tools/sim-variants.js "C:\...\civilwar.db"
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const {
  computeMatchMetrics,
  buildCalibration,
  setCalibration,
  DEFAULT_TEMPLATES,
  round
} = require('../electron/metrics')
const { classOf } = require('../electron/champion-classes')
const { setChampionClassResolver } = require('../electron/metrics')
setChampionClassResolver(classOf)

const buf = new Uint8Array(fs.readFileSync(src))

;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(buf)
  const q = (sql, params = []) => {
    const st = db.prepare(sql)
    try {
      st.bind(params)
      const out = []
      while (st.step()) out.push(st.getAsObject())
      return out
    } finally {
      st.free()
    }
  }

  const matches = q('SELECT match_id, duration FROM matches')
  const detailsBy = {}
  for (const m of matches) detailsBy[m.match_id] = q('SELECT * FROM match_details WHERE match_id = ?', [m.match_id])

  const toPlayers = (list) =>
    list.map((d) => ({
      team: d.is_win ? 'blue' : 'red',
      is_win: d.is_win,
      position: d.position,
      champion_name: d.champion_name,
      damage: d.damage,
      damage_taken: d.damage_taken,
      gold: d.gold,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      participation: d.team_participation,
      ward: d.ward_placed
    }))

  // 一次跑完，返回 { 位置: {rows:[{player,score}], sum, sq, n} }
  function runPass(kMap, weights) {
    const out = {}
    for (const m of matches) {
      const list = detailsBy[m.match_id]
      if (!list.length) continue
      const players = toPlayers(list)
      computeMatchMetrics(players, weights, { duration: m.duration, calibK: kMap })
      players.forEach((p, i) => {
        const pos = p.position || '未分路'
        out[pos] = out[pos] || { scores: [], sum: 0, sq: 0, n: 0, rows: [] }
        const s = p.comprehensive_score
        if (s == null) return
        out[pos].scores.push(s)
        out[pos].sum += s
        out[pos].sq += s * s
        out[pos].n++
        out[pos].rows.push({ player: list[i].player_id, score: s })
      })
    }
    return out
  }

  function personAvg(agg) {
    const map = {}
    for (const v of Object.values(agg)) {
      for (const r of v.rows) {
        map[r.player] = map[r.player] || { sum: 0, n: 0 }
        map[r.player].sum += r.score
        map[r.player].n++
      }
    }
    return Object.entries(map)
      .map(([p, v]) => ({ player: p, games: v.n, avg: v.sum / v.n }))
      .sort((a, b) => b.avg - a.avg)
  }

  const nameOf = (pid) => {
    const r = q(
      `SELECT COALESCE(pr.person_name, p.display_name, ?) AS n FROM players p
       LEFT JOIN persons pr ON pr.person_id = p.person_id WHERE p.player_id = ?`,
      [pid, pid]
    )[0]
    return (r && r.n ? String(r.n).replace(/#.*$/, '') : pid).trim()
  }

  // 基线：库里现成的 v2b 评分
  const baseRows = q('SELECT player_id, comprehensive_score FROM match_details WHERE comprehensive_score IS NOT NULL')
  const baseMap = {}
  for (const r of baseRows) {
    baseMap[r.player_id] = baseMap[r.player_id] || { sum: 0, n: 0 }
    baseMap[r.player_id].sum += r.comprehensive_score
    baseMap[r.player_id].n++
  }
  const baseline = Object.entries(baseMap)
    .map(([p, v]) => ({ player: p, games: v.n, avg: v.sum / v.n }))
    .sort((a, b) => b.avg - a.avg)
  const baseRank = {}
  baseline.forEach((r, i) => (baseRank[r.player] = i + 1))

  const variants = [
    { name: 'affine + σ1.7/不限幅', method: 'affine', strength: 1, targetSd: 1.7 },
    { name: 'affine + σ1.7/k∈[0.6,1.25]', method: 'affine', strength: 1, targetSd: 1.7, kMin: 0.6, kMax: 1.25 },
    { name: 'affine + σ1.6/k∈[0.65,1.2]', method: 'affine', strength: 1, targetSd: 1.6, kMin: 0.65, kMax: 1.2 },
    { name: 'affine + σ1.7/k∈[0.7,1.15]', method: 'affine', strength: 1, targetSd: 1.7, kMin: 0.7, kMax: 1.15 }
  ]

  console.log('基准（v2b 库内评分）')
  console.log('  五位置均分：', avgByPos(baseline, q))
  console.log('  前 8：', baseline.slice(0, 8).map((r) => `${nameOf(r.player)} ${round(r.avg, 2)}`).join('，'))

  for (const v of variants) {
    const rows = q(
      `SELECT position, damage_ratio, damage_per_min, damage_conversion, tank_ratio, tank_conversion,
              damage_tank_ratio, gold_per_min, gold_ratio, economy_rate, kda_factor,
              team_participation AS participation, kill_participation, assist_ratio, death_cost, ward_per_min
       FROM match_details`
    )
    const calib = buildCalibration(rows, { method: v.method })
    setCalibration(calib)
    const pass1 = runPass(null, DEFAULT_TEMPLATES)
    const mean = {}
    const k = {}
    for (const [pos, x] of Object.entries(pass1)) {
      const m = x.sum / x.n
      const sd = Math.sqrt(Math.max(x.sq / x.n - m * m, 0))
      mean[pos] = m
      const kMin = v.kMin || 0.3
      const kMax = v.kMax || 4
      k[pos] = x.n >= 10 && sd > 0.05 ? Math.min(kMax, Math.max(kMin, (v.targetSd || 1.2) / sd)) : 1
    }
    const kMap = { target: 7, mean, k, strength: v.strength }
    const pass2 = runPass(kMap, DEFAULT_TEMPLATES)
    const ranks = personAvg(pass2)
    const rankMap = {}
    ranks.forEach((r, i) => (rankMap[r.player] = i + 1))

    const posAvg = Object.entries(pass2).map(([p, x]) => `${p} ${round(x.sum / x.n, 2)}`).join('  ')
    // 排名波动：只看 >=6 场的人
    let move = 0
    let cnt = 0
    let maxMove = 0
    for (const r of ranks) {
      if (r.games < 6 || !baseRank[r.player]) continue
      const d = Math.abs(rankMap[r.player] - baseRank[r.player])
      move += d
      cnt++
      maxMove = Math.max(maxMove, d)
    }
    const pick = (n) => {
      const r = ranks.find((x) => nameOf(x.player).includes(n))
      if (!r) return `${n} —`
      return `${n} ${round(r.avg, 2)}(第${rankMap[r.player]})`
    }
    console.log(`\n${v.name}`)
    console.log('  五位置均分：' + posAvg)
    console.log('  前 8：', ranks.slice(0, 8).map((r) => `${nameOf(r.player)} ${round(r.avg, 2)}`).join('，'))
    console.log(`  平均名次变动 ${round(move / Math.max(cnt, 1), 2)} 位，最大 ${maxMove} 位（${cnt} 人）`)
    console.log('  ' + ['化气丸', '皮克斯', '天堂', '吨吨', '给了', '西瓜', '阿妄'].map(pick).join('  '))
    const sdAll = (() => {
      const all = []
      for (const x of Object.values(pass2)) all.push(...x.scores)
      const m = all.reduce((a, b) => a + b, 0) / all.length
      return Math.sqrt(all.reduce((a, b) => a + (b - m) ** 2, 0) / all.length)
    })()
    console.log(`  全体标准差 ${round(sdAll, 2)}，最高分 ${round(Math.max(...ranks.map((r) => r.avg)), 2)}`)
  }
  db.close()

  function avgByPos() {
    return '（见下）'
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
