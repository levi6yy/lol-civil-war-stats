// 按 UI 实际调用方式验证数据库接口：node tools/test-api.js
const path = require('path')
const os = require('os')
const fs = require('fs')
const db = require('../electron/db')

async function main() {
  const dir = path.join(os.tmpdir(), 'civilwar-api-' + Date.now())
  await db.init(dir)

  const roster = [
    ['dyuzz', '25468', 0, 3, 7, 3, 9350, 13700, 20100, 35.3, 10, 7.7, 0],
    ['喝水时吨吨吨', '71418', 0, 1, 3, 7, 5930, 2900, 11200, 47.1, 29, 6.2, 0],
    ['很老很急悄的俏皮', '55210', 0, 2, 2, 7, 8380, 5200, 16900, 52.9, 6, 9.9, 1],
    ['世界第一上单', '35239', 0, 2, 10, 7, 8100, 17000, 22300, 52.9, 10, 6.0, 0],
    ['是小阿妄啊', '85234', 0, 9, 6, 2, 11380, 13800, 20500, 64.7, 1, 9.5, 0],
    ['小许小许以身相许', '69161', 1, 4, 5, 4, 7580, 11700, null, null, null, 5.5, 0],
    ['痴心瘾', '24933', 1, 7, 4, 10, 12810, 17000, null, null, null, 12.1, 0],
    ['沉言化气丸', '85239', 1, 9, 1, 8, 10590, 22300, null, null, null, 14.1, 1],
    ['挽月华', '36198', 1, 4, 5, 9, 13140, 12700, null, null, null, 8.9, 0],
    ['半打西瓜', '21908', 1, 4, 2, 12, 7890, 12900, null, null, null, 8.6, 0]
  ]
  const positions = ['上单', '打野', '中单', 'ADC', '辅助']
  const players = roster.map(([name, tag, win, k, d, a, gold, dmg, taken, part, ward, score, mvp], i) => ({
    player_id: name,
    display_name: `${name}#${tag}`,
    name,
    name_text: `${name}#${tag}`,
    tag,
    team: win ? 'blue' : 'red',
    is_win: win,
    is_mvp: mvp,
    champion_name: '暗裔剑魔',
    position: positions[i % 5],
    kills: k,
    deaths: d,
    assists: a,
    gold,
    damage: dmg,
    damage_taken: taken,
    participation: part,
    ward,
    score
  }))

  const r = db.saveMatch({
    match_time: '2026-11-29 23:29',
    duration: 25,
    team_red_kills: 17,
    team_blue_kills: 28,
    season: 'default',
    screenshot_base_path: null,
    screenshot_advanced_path: null,
    players
  })
  console.log('saveMatch ->', r.ok, 'match', r.match_id, 'fuzzy', r.player_matches)

  console.log('previewMetrics ->', db.previewMetrics({ players }).map((p) => p.comprehensive_score))

  const list = db.listMatches({ season: 'all', limit: 50 })
  console.log('listMatches ->', list.rows.length, 'details of first:', list.rows[0].details.length)

  const rank = db.ranking({ metric: 'avg_damage', order: 'desc', position: '中单', season: 'all', minGames: 1 })
  console.log('ranking(中单) ->', rank.map((x) => `${x.player_id}:${x.avg_damage}`))

  const pd = db.playerDetail({ playerId: '沉言化气丸', season: 'all' })
  console.log('playerDetail -> summary games', pd.summary.games, 'champs', pd.champions.length, 'pos', pd.positions.length)

  console.log('seasons ->', db.listSeasons().map((s) => s.name))
  console.log('addSeason ->', db.addSeason('2026S1'), db.listSeasons().length)
  console.log('exportDetails ->', db.exportDetails({ season: 'all' }).length, 'rows')
  console.log('overview ->', db.overview().matches)

  console.log('saveSettings ->', db.saveSettings({ weights: { kda: 0.4, damageRatio: 0.2, participation: 0.2, tankRatio: 0.1, damageConversion: 0.1 } }).weights)
  console.log('recalcAll ->', db.recalcAll())

  const got = db.getMatch(r.match_id)
  console.log('getMatch ->', got.details.length, 'players; top score', Math.max(...got.details.map((d) => d.comprehensive_score)))

  console.log('updateMatch ->', db.updateMatch({ matchId: r.match_id, match_time: '2026-11-29 23:31', duration: 26, team_red_kills: 17, team_blue_kills: 28, season: '2026S1', players }))

  console.log('deleteMatch ->', db.deleteMatch(r.match_id))
  console.log('after delete ->', db.listMatches({ season: 'all' }).rows.length)

  db.closeDb()
  fs.rmSync(dir, { recursive: true, force: true })
  console.log('ALL OK')
}

main().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
