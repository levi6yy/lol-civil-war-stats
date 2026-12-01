// 位置公平校准（评分 3.0）端到端校验：拿备份库副本跑真实 db 重算链路
// 用法：node tools/test-fair.js "C:\...\civilwar.db"
const fs = require('fs')
const path = require('path')
const os = require('os')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fair-'))
fs.copyFileSync(src, path.join(tmpDir, 'civilwar.db'))

process.env.CIVILWAR_DATA_DIR = tmpDir

const db = require('../electron/db')

;(async () => {
  const t0 = Date.now()
  await db.init(tmpDir)
  const info = db.scoringInfo()
  console.log('== 评分体系', info.version, '| 模式', info.mode, '| 目标分', info.target)
  console.log('用时', Date.now() - t0, 'ms')
  console.log('\n== 各位置（重算后）')
  console.log('位置   场次  均分   最低   最高   校准K')
  for (const r of info.byPos) {
    console.log(
      String(r.position).padEnd(6),
      String(r.games).padStart(4),
      String(r.avg_score).padStart(6),
      String(r.min_score).padStart(6),
      String(r.max_score).padStart(6),
      String((info.k || {})[r.position]).padStart(7)
    )
  }
  console.log('全部', info.overall.games, '场  均分', info.overall.avg_score, ' 区间', info.overall.min_score, '~', info.overall.max_score)

  console.log('\n== 选手排名（>=4 场）')
  const rows = db.ranking({ metric: 'avg_score', order: 'desc', season: 'all', minGames: 4 })
  rows.slice(0, 15).forEach((r, i) => {
    console.log(String(i + 1).padStart(3), String(r.name || r.player_id).padEnd(10), String(r.games).padStart(3), '场', String(r.avg_score).padStart(6))
  })

  const pick = (n) => rows.find((r) => String(r.name || '').includes(n))
  for (const n of ['皮克斯', '天堂', '给了', '吨吨']) {
    const p = pick(n)
    if (!p) continue
    const rank = rows.indexOf(p) + 1
    console.log(
      `\n${n}: ${p.games} 场，均分 ${p.avg_score}（第 ${rank}），承伤差 ${p.avg_tank_conversion} pt，伤转 ${p.avg_damage_conversion} 倍，分钟插眼 ${p.avg_ward_per_min}`
    )
  }

  // 一局明细看看 score_detail 结构
  const m = db.listMatches({ limit: 1 })
  const one = db.getMatch(m.rows[0].match_id)
  const d = one.details[0]
  console.log('\n== 单局样例', one.match.match_time, d.name, d.champion_name, d.position, '得分', d.comprehensive_score)
  const sd = JSON.parse(d.score_detail)
  console.log('  raw', sd.raw, '| 位置均值', sd.posMean, '× k', sd.posK, '→', sd.score)
  console.log('  维度', Object.entries(sd.dims).map(([k, v]) => `${v.label} ${v.score}(${v.weight}%)`).join(' / '))
  console.log('  承伤差原始值', d.tank_conversion, '| 标签', d.tags)

  db.closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})().catch((e) => {
  console.error('失败:', e)
  process.exit(1)
})
