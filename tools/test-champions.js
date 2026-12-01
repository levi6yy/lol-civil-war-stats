// 校验排行榜「常用英雄」与胜负系数
const fs = require('fs')
const path = require('path')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const dir = path.join(__dirname, '..', 'shots', 'data-champ')
fs.mkdirSync(dir, { recursive: true })
fs.copyFileSync(src, path.join(dir, 'civilwar.db'))

;(async () => {
  const db = require('../electron/db')
  await db.init(dir)
  const rows = db.ranking({ metric: 'avg_score', order: 'desc', minGames: 1 })
  rows.slice(0, 12).forEach((r, i) => {
    const champs = (r.champions || [])
      .map((c) => `${c.champion} ${c.games}场${c.win_rate}%`)
      .join(' / ')
    console.log(`${String(i + 1).padStart(2)} ${String(r.name).padEnd(6)} ${String(r.avg_score).padEnd(5)} 胜率${String(r.win_rate).padEnd(6)} ${champs}`)
  })
  db.closeDb()
})()
