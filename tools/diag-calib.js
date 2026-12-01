// 打印某位置的标定阈值 + 某选手的原始值
// 用法：node tools/diag-calib.js "db" 辅助 吨吨
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const dbPath = process.argv[2]
const pos = process.argv[3] || '辅助'
const who = process.argv[4] || ''

;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(dbPath)))
  const one = (sql, p = []) => {
    const st = db.prepare(sql)
    try {
      st.bind(p)
      const out = []
      while (st.step()) out.push(st.getAsObject())
      return out
    } finally {
      st.free()
    }
  }
  const settings = {}
  for (const r of one('SELECT key, value FROM settings')) settings[r.key] = r.value
  const calib = JSON.parse(settings.scoring_calib || '{}')
  console.log('标定方法', calib.mode, '| 样本', JSON.stringify(calib.samples))
  console.log('\n' + pos + ' 的阈值：')
  for (const [k, v] of Object.entries(calib.metrics || {})) {
    if (v[pos]) console.log('  ' + k.padEnd(18), JSON.stringify(v[pos]))
  }
  if (who) {
    const rows = one(
      `SELECT d.champion_name, d.ward_per_min, d.damage_ratio, d.economy_rate, d.kda_factor,
              d.team_participation, d.comprehensive_score
       FROM match_details d LEFT JOIN players p ON p.player_id = d.player_id
       LEFT JOIN persons pr ON pr.person_id = p.person_id
       WHERE COALESCE(pr.person_name, p.display_name, d.player_id) LIKE ? AND d.position = ?`,
      ['%' + who + '%', pos]
    )
    console.log(`\n${who} 的 ${pos} 原始值：`)
    for (const r of rows) {
      console.log(
        ' ',
        String(r.champion_name).padEnd(6),
        '插眼/分', r.ward_per_min,
        '伤占', r.damage_ratio,
        '经济兑现', r.economy_rate,
        'KDA', r.kda_factor,
        '参团', r.team_participation,
        '→', r.comprehensive_score
      )
    }
  }
  db.close()
})()
