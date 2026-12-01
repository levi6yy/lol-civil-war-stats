// 数据库自测：node tools/test-db.js
const path = require('path')
const os = require('os')
const fs = require('fs')
const db = require('../electron/db')

async function main() {
  const dir = path.join(os.tmpdir(), 'civilwar-test-' + Date.now())
  await db.init(dir)
  console.log('champions:', db.listChampions().length)

  const players = []
  const POS = {
    dyuzz: 'ADC',
    喝水时吨吨吨: '辅助',
    很老很急悄的俏皮: '中单',
    世界第一上单: '上单',
    是小阿妄啊: '打野',
    小许小许以身相许: '上单',
    痴心瘾: '打野',
    沉言化气丸: '中单',
    挽月华: 'ADC',
    半打西瓜: '辅助'
  }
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
  for (const [name, tag, win, k, d, a, gold, dmg, taken, part, ward, score, mvp] of roster) {
    players.push({
      player_id: name,
      display_name: `${name}#${tag}`,
      name,
      tag,
      team: win ? 'blue' : 'red',
      is_win: win,
      is_mvp: mvp,
      kills: k,
      deaths: d,
      assists: a,
      gold,
      damage: dmg,
      damage_taken: taken,
      participation: part,
      ward,
      score,
      champion_name: '测试英雄',
      position: POS[name] || '中单'
    })
  }

  const r = db.saveMatch({
    match_time: '2026-11-29 23:29',
    duration: 25,
    team_red_kills: 17,
    team_blue_kills: 28,
    season: 'default',
    players
  })
  console.log('saveMatch:', r)

  const dup = db.saveMatch({
    match_time: '2026-11-29 23:29',
    duration: 25,
    team_red_kills: 17,
    team_blue_kills: 28,
    players
  })
  console.log('duplicate check:', dup)

  const rank = db.ranking({ metric: 'avg_score', season: 'all', minGames: 1 })
  console.log('ranking top3:', rank.slice(0, 3).map((x) => `${x.player_id} ${x.avg_score} games=${x.games}`))

  const detail = db.playerDetail({ playerId: '沉言化气丸' })
  console.log('detail summary:', detail.summary)
  console.log('champions:', detail.champions)
  console.log('positions:', detail.positions)
  console.log('history:', detail.history.length)
  console.log('tags sample:', detail.history[0]?.tags)

  const m = db.getMatch(r.match_id)
  console.log('match players:', m.details.map((x) => `${x.player_id}:${x.comprehensive_score}`).join(', '))

  console.log('overview:', db.overview())
  console.log('recalc:', db.recalcAll())
  db.closeDb()
  fs.rmSync(dir, { recursive: true, force: true })
}

main().catch((e) => {
  console.error('FAILED:', e)
  process.exit(1)
})
