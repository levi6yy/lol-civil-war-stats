// 验证升级路径：老库（v3i，pos_calib 无 win_delta、无 scoring_tuning）启动后应自动重算一次
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-v3h', 'civilwar.db')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upg-'))
const dst = path.join(tmpDir, 'civilwar.db')
fs.copyFileSync(src, dst)

;(async () => {
  // 先把库改成「老状态」
  const SQL = await initSqlJs()
  const d = new SQL.Database(fs.readFileSync(dst))
  d.run("UPDATE settings SET value='v3i' WHERE key='scoring_version'")
  const row = d.exec("SELECT value FROM settings WHERE key='pos_calib'")
  if (row.length) {
    const pc = JSON.parse(row[0].values[0][0])
    delete pc.win_delta
    d.run('UPDATE settings SET value=? WHERE key=?', [JSON.stringify(pc), 'pos_calib'])
  }
  d.run("DELETE FROM settings WHERE key='scoring_tuning'")
  fs.writeFileSync(dst, Buffer.from(d.export()))
  d.close()

  process.env.CIVILWAR_DATA_DIR = tmpDir
  delete require.cache[require.resolve('../electron/db')]
  const db = require('../electron/db')
  await db.init(tmpDir)
  const info = db.scoringInfo()
  const s = db.getSettings ? db.getSettings() : {}
  console.log('version      ', info.version)
  console.log('pos_keep     ', info.pos_keep, '| win_delta', info.win_delta)
  console.log('tuning 落库  ', JSON.stringify(s.scoring_tuning))
  console.log('pos_calib    ', 'keep=' + s.pos_calib.pos_keep, 'win=' + s.pos_calib.win_delta)
  console.log('五位置       ', info.byPos.map((x) => x.position + ':' + x.avg_score).join(','))

  // 再启动一次：不应再重算
  db.closeDb()
  delete require.cache[require.resolve('../electron/db')]
  const db2 = require('../electron/db')
  await db2.init(tmpDir)
  const i2 = db2.scoringInfo()
  console.log('二次启动     ', 'built_at 未变？', i2.calib_built_at, '| keep', i2.pos_keep, '| win', i2.win_delta)
  db2.closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})().catch((e) => {
  console.error('失败:', e)
  process.exit(1)
})
