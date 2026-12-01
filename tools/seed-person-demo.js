// 造演示数据：node tools/seed-person-demo.js
const fs = require('fs')
const path = require('path')
const db = require('../electron/db')

const DIR = process.env.SEED_DIR || path.join(process.env.TEMP || '/tmp', 'cw-person-demo')

const LOSE = [
  ['dyuzz', '阿卡丽', '上单', 3, 7, 3, 9350, 13700, 20100, 35.3, 10, 7.7],
  ['喝水时咂咂咂', '古拉加斯', '打野', 1, 3, 7, 5930, 2900, 11200, 47.1, 29, 6.2],
  ['很老很急悄的俏皮', '辛德拉', '中单', 2, 2, 7, 8380, 5200, 16900, 52.9, 6, 9.9],
  ['世界第一上单', '韦鲁斯', 'ADC', 2, 10, 7, 8100, 17000, 22300, 52.9, 10, 6.0],
  ['是小阿妄啊', '诺提勒斯', '辅助', 9, 6, 2, 11380, 13800, 20500, 64.7, 8, 9.5]
]
const WIN = [
  ['小许小许以身相许', '菲兹', '中单', 4, 5, 4, 7580, 11700, null, null, null, 5.5],
  ['痴心瘾', '赵信', '打野', 7, 4, 10, 12810, 17000, null, 58.8, null, 12.1],
  ['沉言化气丸', '亚索', 'ADC', 9, 1, 8, 10590, 22300, null, 70.6, null, 14.1],
  ['挽月华', '莫甘娜', '辅助', 4, 5, 9, 13140, 12700, null, 55.9, null, 8.9],
  ['半打西瓜', '盖伦', '上单', 4, 2, 12, 7890, 12900, null, 47.1, null, 8.6]
]

function players(win) {
  return (win ? WIN : LOSE).map((r) => ({
    player_id: r[0],
    display_name: r[0],
    name: r[0],
    champion_name: r[1],
    position: r[2],
    is_win: win ? 1 : 0,
    kills: r[3],
    deaths: r[4],
    assists: r[5],
    gold: r[6],
    damage: r[7],
    damage_taken: r[8],
    participation: r[9],
    ward: r[10]
  }))
}

async function main() {
  fs.rmSync(DIR, { recursive: true, force: true })
  await db.init(DIR)
  db.saveMatch({
    match_time: '2026-11-29 23:29',
    duration: 25,
    team_red_kills: 17,
    team_blue_kills: 28,
    players: [...players(false), ...players(true)]
  })
  db.saveMatch({
    match_time: '2026-11-30 21:10',
    duration: 31,
    team_red_kills: 22,
    team_blue_kills: 15,
    players: [...players(true), ...players(false)].map((p) => ({ ...p, is_win: p.is_win ? 0 : 1 }))
  })
  const laowang = db.createPerson({ name: '老王' }).person
  const xiaoli = db.createPerson({ name: '小李' }).person
  db.bindAccounts({ personId: laowang.person_id, playerIds: ['dyuzz', '小许小许以身相许'] })
  db.bindAccounts({ personId: xiaoli.person_id, playerIds: ['半打西瓜'] })
  console.log('seeded at', DIR)
  console.log('ranking:')
  db.ranking().forEach((r) => console.log('  ', r.name, r.accounts, r.games, r.win_rate, r.avg_score))
  console.log('persons:', db.listPersons().map((p) => `${p.person_name}(${p.account_count}账号/${p.games}场)`).join(', '))
  db.closeDb()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
