// 诊断：把某几位选手在 v2b（库内已存 score_detail）里的维度均值打出来
// 用法：node tools/diag-dims.js "db路径" 化气丸 吨吨
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const dbPath = process.argv[2]
const names = process.argv.slice(3)
if (!names.length) names.push('化气丸', '吨吨', '皮克斯', '天堂')

;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(dbPath)))
  const st = db.prepare(
    `SELECT COALESCE(pr.person_name, p.display_name, d.player_id) AS n, d.position AS pos,
            d.score_detail AS sd, d.comprehensive_score AS cs
     FROM match_details d
     LEFT JOIN players p ON p.player_id = d.player_id
     LEFT JOIN persons pr ON pr.person_id = p.person_id`
  )
  const acc = {}
  while (st.step()) {
    const r = st.getAsObject()
    let sd = {}
    try {
      sd = JSON.parse(r.sd || '{}')
    } catch (e) {
      continue
    }
    const a = (acc[r.n] = acc[r.n] || { n: 0, sum: 0, pos: {} })
    a.n++
    a.sum += r.cs || 0
    const p = (a.pos[r.pos] = a.pos[r.pos] || { n: 0, sum: 0, d: {} })
    p.n++
    p.sum += r.cs || 0
    for (const [k, v] of Object.entries(sd.dims || {})) {
      p.d[k] = (p.d[k] || 0) + (v.score || 0)
    }
  }
  for (const name of names) {
    const a = acc[name]
    if (!a) {
      console.log(name, '未找到')
      continue
    }
    console.log(`${name} 共 ${a.n} 场，均分 ${(a.sum / a.n).toFixed(2)}`)
    for (const [pos, p] of Object.entries(a.pos)) {
      const dims = Object.entries(p.d)
        .map(([k, v]) => `${k} ${(v / p.n).toFixed(2)}`)
        .join('  ')
      console.log(`  ${pos} ${p.n} 场 均分 ${(p.sum / p.n).toFixed(2)} | ${dims}`)
    }
  }
  db.close()
})()
