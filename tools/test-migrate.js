// 旧库升级自测：构造没有新指标列的旧库 → init 后应自动补列并重算
// 用法: node tools/test-migrate.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const initSqlJs = require('sql.js')

const dir = path.join(os.tmpdir(), 'civilwar-migrate-' + Date.now())

;(async () => {
  fs.mkdirSync(dir, { recursive: true })
  const SQL = await initSqlJs({
    locateFile: (f) => path.join(path.dirname(require.resolve('sql.js')), f)
  })
  const old = new SQL.Database()
  old.run(`
    CREATE TABLE matches (match_id INTEGER PRIMARY KEY AUTOINCREMENT, match_time TEXT, duration INTEGER,
      team_red_kills INTEGER, team_blue_kills INTEGER, screenshot_base_path TEXT, screenshot_advanced_path TEXT,
      season TEXT, create_time TEXT, notes TEXT);
    CREATE TABLE players (player_id TEXT PRIMARY KEY, display_name TEXT, tag TEXT, create_time TEXT, last_seen TEXT);
    CREATE TABLE champions (champion_id INTEGER PRIMARY KEY AUTOINCREMENT, champion_name TEXT UNIQUE, alias TEXT);
    CREATE TABLE match_details (detail_id INTEGER PRIMARY KEY AUTOINCREMENT, match_id INTEGER, player_id TEXT,
      champion_name TEXT, position TEXT, is_win INTEGER, is_mvp INTEGER, kills INTEGER, deaths INTEGER, assists INTEGER,
      gold REAL, damage REAL, damage_taken REAL, team_participation REAL, ward_placed REAL, score REAL,
      damage_ratio REAL, tank_ratio REAL, damage_conversion REAL, tank_conversion REAL, kda_factor REAL,
      comprehensive_score REAL, match_rank INTEGER, score_detail TEXT);
    CREATE TABLE seasons (name TEXT PRIMARY KEY, create_time TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  `)
  old.run(`INSERT INTO matches (match_time, duration, team_red_kills, team_blue_kills, season, create_time, notes)
           VALUES ('2026-11-20 21:00', 30, 20, 25, 'default', '2026-11-20 21:30:00', '')`)
  const roster = [
    ['老选手A', 1, 8, 3, 6, 12000, 21000, 15000, 60, 12],
    ['老选手B', 1, 3, 5, 10, 8000, 9000, 22000, 55, 8],
    ['老选手C', 1, 5, 4, 8, 10000, 15000, 18000, 58, 15],
    ['老选手D', 1, 6, 2, 7, 11000, 18000, 16000, 62, 6],
    ['老选手E', 1, 2, 6, 12, 7000, 7000, 20000, 50, 20],
    ['老选手F', 0, 4, 6, 5, 9000, 13000, 17000, 45, 9],
    ['老选手G', 0, 7, 5, 4, 11500, 20000, 14000, 48, 7],
    ['老选手H', 0, 2, 7, 6, 7500, 8000, 21000, 42, 11],
    ['老选手I', 0, 5, 4, 9, 10500, 16000, 15500, 52, 14],
    ['老选手J', 0, 3, 6, 8, 8500, 9500, 19000, 46, 18]
  ]
  for (const [name, win, k, d, a, gold, dmg, taken, part, ward] of roster) {
    old.run(`INSERT INTO players VALUES (?,?,?,?,?)`, [name, name, '', '2026-11-20 21:00:00', '2026-11-20 21:00:00'])
    old.run(
      `INSERT INTO match_details (match_id, player_id, champion_name, position, is_win, is_mvp, kills, deaths, assists,
        gold, damage, damage_taken, team_participation, ward_placed, score) VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [name, '旧英雄', ['上单', '打野', '中单', 'ADC', '辅助'][roster.findIndex((r) => r[0] === name) % 5], win, 0, k, d, a, gold, dmg, taken, part, ward, 7]
    )
  }
  fs.writeFileSync(path.join(dir, 'civilwar.db'), Buffer.from(old.export()))
  old.close()

  const db = require('../electron/db')
  await db.init(dir)
  const detail = db.getMatch(1)
  console.log('列示例:', Object.keys(detail.details[0]).filter((k) => ['economy_rate', 'tags', 'ward_per_min', 'damage_per_min'].includes(k)))
  console.log('玩家评分:', detail.details.map((d) => `${d.player_id}:${d.comprehensive_score}`).join(', '))
  console.log('标签:', detail.details[0].player_id, detail.details[0].tags)
  console.log('榜单:', db.ranking({ metric: 'avg_score', season: 'all', minGames: 1 }).map((r) => `${r.player_id}:${r.avg_score}`).join(', '))
  db.closeDb()
  fs.rmSync(dir, { recursive: true, force: true })
})().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
