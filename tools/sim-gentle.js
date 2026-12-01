// 温和度扫描：同一份备份，改 target / shrink，看排名怎么动（走真实 ranking 口径，按选手聚合）
// 用法：node tools/sim-gentle.js "备份 db"
const fs = require('fs')
const path = require('path')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const dir = path.join(__dirname, '..', 'shots', 'data-sim')
fs.mkdirSync(dir, { recursive: true })

const WATCH = ['化气丸', '吨吨', '皮克斯', '天堂', '月', '世一上', '给了', '寄忘', '阿妄', '西瓜']
const VARIANTS = [
  { label: 'A 目标7.35 shrink0.45', target: 7.35, shrink: 0.45 },
  { label: 'B 目标7.35 shrink0.6', target: 7.35, shrink: 0.6 },
  { label: 'C 目标7.0 shrink0.45', target: 7.0, shrink: 0.45 },
  { label: 'D 目标7.35 shrink1(纯affine)', target: 7.35, shrink: 1 }
]

;(async () => {
  const db = require('../electron/db')
  const snapshots = []
  for (const v of VARIANTS) {
    fs.copyFileSync(src, path.join(dir, 'civilwar.db'))
    await db.init(dir)
    await db.recalibrate({ target: v.target, shrink: v.shrink })
    const rows = db.ranking({ metric: 'avg_score', order: 'desc', minGames: 1 })
    const list = rows.filter((r) => r.games >= 4).map((r) => ({ name: r.name, games: r.games, score: r.avg_score }))
    const info = db.scoringInfo()
    snapshots.push({ v, list, info })
    db.closeDb()
  }

  for (const s of snapshots) {
    console.log('\n=== ' + s.v.label + ' | 五位置均分 ' + s.info.byPos.map((p) => p.position + ':' + p.avg_score).join(' ') +
      ' | 全体 σ ' + s.info.overall.sd_score + ' | 区间 ' + s.info.overall.min_score + '~' + s.info.overall.max_score)
    console.log('  前 8：' + s.list.slice(0, 8).map((r, i) => `${i + 1}.${r.name} ${r.score}`).join('  '))
    console.log('  关注：' + WATCH.map((n) => {
      const i = s.list.findIndex((r) => r.name === n)
      return i < 0 ? `${n} 无` : `${n} ${s.list[i].score}(第${i + 1})`
    }).join('  '))
    const pos = s.info.k
    console.log('  k：' + Object.entries(pos).map(([k, v]) => k + ' ' + v).join(' '))
  }
})()
