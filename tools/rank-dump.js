// 直接读两个库的 comprehensive_score，按「人」聚合并排名（复刻界面排序：均分降序，场次降序）
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const dbs = process.argv.slice(2)

;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  for (const p of dbs) {
    const db = new SQL.Database(new Uint8Array(fs.readFileSync(p)))
    const st = db.prepare(
      `SELECT COALESCE(pr.person_name, p.display_name, d.player_id) AS n,
              COUNT(*) AS g, AVG(d.comprehensive_score) AS s
       FROM match_details d
       LEFT JOIN players p ON p.player_id = d.player_id
       LEFT JOIN persons pr ON pr.person_id = p.person_id
       WHERE d.comprehensive_score IS NOT NULL
       GROUP BY COALESCE(pr.person_id, d.player_id)
       ORDER BY s DESC, g DESC`
    )
    const rows = []
    while (st.step()) rows.push(st.getAsObject())
    console.log(`\n== ${path.basename(path.dirname(p))}/${path.basename(p)}  ${rows.length} 人`)
    rows.slice(0, 20).forEach((r, i) => console.log(`  ${String(i + 1).padStart(2)} ${String(r.n).padEnd(8)} ${r.s.toFixed(2)}  ${r.g}场`))
    for (const nm of ['化气丸', '皮克斯', '吨吨', '天堂'])
      console.log(`   ${nm}: 第${rows.findIndex((r) => String(r.n).includes(nm)) + 1}`)
    db.close()
  }
})()
