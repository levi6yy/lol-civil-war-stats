// 把备份复制到 shots/data-new 并按当前代码重新标定（用于对比 v2b 与新口径）
// 用法：node tools/recalc-copy.js "源 db"
const fs = require('fs')
const path = require('path')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const dir = path.join(__dirname, '..', 'shots', 'data-new')
fs.mkdirSync(dir, { recursive: true })
fs.copyFileSync(src, path.join(dir, 'civilwar.db'))

const db = require('../electron/db')
;(async () => {
  await db.init(dir)
  const info = db.scoringInfo()
  console.log('模式', info.mode, '| 均值', info.overall.avg_score, '| 各位置', info.byPos.map((p) => p.position + ':' + p.avg_score).join(' '))
  console.log('K', JSON.stringify(info.k), 'σ', JSON.stringify(info.sd))
  db.closeDb()
})()
