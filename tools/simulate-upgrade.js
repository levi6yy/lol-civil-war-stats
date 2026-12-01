// 模拟「旧版本数据库」：把评分写成 0~100 的旧值，并删掉 scoring_version，验证启动自动重算
const fs = require('fs'), path = require('path')
const initSqlJs = require('sql.js')
const file = path.join(__dirname, '..', 'shots', 'data-s20', 'civilwar.db')
;(async () => {
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(file)))
  db.run("UPDATE match_details SET comprehensive_score = 55")
  db.run("DELETE FROM settings WHERE key = 'scoring_version'")
  fs.writeFileSync(file, Buffer.from(db.export()))
  const r = db.exec("SELECT comprehensive_score FROM match_details LIMIT 3")
  console.log('写入旧分数:', JSON.stringify(r[0].values))
})()
