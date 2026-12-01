// 查看数据目录里的对局概况：node tools/db-peek.js <dataDir>
const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

;(async () => {
  const dir = process.argv[2] || path.join(__dirname, '..', 'data')
  const file = path.join(dir, 'civilwar.db')
  if (!fs.existsSync(file)) {
    console.log('数据库不存在:', file)
    return
  }
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f) })
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(file)))
  const q = (sql) => {
    const r = db.exec(sql)
    return r[0] ? r[0].values : []
  }
  console.log('对局数:', q('select count(*) from matches')[0][0])
  console.log('选手数:', q('select count(*) from players')[0][0])
  console.log('详情行:', q('select count(*) from match_details')[0][0])
  console.log('对局列表:', JSON.stringify(q('select match_id, match_time, duration, team_red_kills, team_blue_kills from matches')))
  console.log('选手:', JSON.stringify(q('select display_name from players limit 20').map((r) => r[0])))
})()
