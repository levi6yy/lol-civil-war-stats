// 看「承伤差」是怎么算出来的：承伤占比 − 经济占比
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const p = process.argv[2]
;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(p)))
  const st = db.prepare(
    `SELECT d.position AS pos,
            COALESCE(pr.person_name, pl.display_name, d.player_id) AS n,
            d.champion_name AS champ, d.tank_ratio AS tr, d.tank_conversion AS tc,
            ROUND(d.economy_rate, 3) AS er, d.gold AS g, d.damage_taken AS tk
     FROM match_details d
     LEFT JOIN players pl ON pl.player_id = d.player_id
     LEFT JOIN persons pr ON pr.person_id = pl.person_id
     WHERE d.tank_conversion IS NOT NULL
     ORDER BY d.tank_conversion DESC`
  )
  const rows = []
  while (st.step()) rows.push(st.getAsObject())
  console.log('承伤差最高 3 条：')
  rows.slice(0, 3).forEach((r) => console.log(' ', r.pos, r.n, r.champ, '承伤占比', r.tr + '%', '承伤差', r.tc, 'pt'))
  console.log('承伤差最低 3 条：')
  rows.slice(-3).forEach((r) => console.log(' ', r.pos, r.n, r.champ, '承伤占比', r.tr + '%', '承伤差', r.tc, 'pt'))
  const byPos = {}
  for (const r of rows) {
    const a = (byPos[r.pos] = byPos[r.pos] || { n: 0, s: 0, tr: 0 })
    a.n++
    a.s += r.tc
    a.tr += r.tr
  }
  console.log('\n各位置均值：')
  for (const [pos, a] of Object.entries(byPos))
    console.log(' ', pos, a.n, '场 | 承伤占比', (a.tr / a.n).toFixed(1) + '%', '| 承伤差', (a.s / a.n).toFixed(2), 'pt')
  const neg = rows.filter((r) => r.tc < 0).length
  console.log(`\n负值 ${neg} / ${rows.length} 条`)
  db.close()
})()
