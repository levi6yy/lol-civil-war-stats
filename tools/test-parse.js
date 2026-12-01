// 开发期自测：node tools/test-parse.js <基础图OCR.json> <高阶图OCR.json>
const fs = require('fs')
const path = require('path')
const { parseScreenshot, mergeParsed } = require('../electron/parser')

function load(p) {
  const j = JSON.parse(fs.readFileSync(p, 'utf8'))
  return j.results ? j.results[0] : j
}

const [a, b] = process.argv.slice(2)
if (!a) {
  console.error('用法: node tools/test-parse.js base.json adv.json')
  process.exit(1)
}

const base = parseScreenshot(load(a))
const adv = b ? parseScreenshot(load(b)) : { meta: {}, players: [], sections: [] }

console.log('基础图分段:', base.sections.map((s) => `${s.team}[${s.signature}] ${s.playerCount}人`).join(' | '))
if (b) console.log('高阶图分段:', adv.sections.map((s) => `${s.team}[${s.signature}] ${s.playerCount}人`).join(' | '))

const m = mergeParsed(base, adv)
console.log('\n对局:', m.match_time, '|', m.duration, '分钟', '| 击杀', m.team_red_kills, '/', m.team_blue_kills)
console.table(
  m.players.map((p) => ({
    阵营: p.is_win ? '胜方' : '败方',
    选手: p.name_text,
    KDA: `${p.kills ?? '-'}/${p.deaths ?? '-'}/${p.assists ?? '-'}`,
    金钱: p.gold,
    伤害: p.damage,
    承伤: p.damage_taken,
    参团: p.participation,
    插眼: p.ward,
    评价: p.score,
    MVP: p.is_mvp,
    缺失: p.missing.join(',')
  }))
)
if (m.warnings.length) {
  console.log('\n警告:')
  m.warnings.forEach((w) => console.log(' -', w))
}
