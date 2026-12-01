// 校验 18 局的击杀合计警告：看每局的红蓝击杀、阵营行合计、顶部比分三者的关系
// 用法: node tools/check-kills.js
const fs = require('fs')
const path = require('path')
const { parseScreenshot, mergeParsed } = require('../electron/parser')

const CACHE = path.join(__dirname, '..', 'shots', 'ocr-cache')
const read = (n) => JSON.parse(fs.readFileSync(path.join(CACHE, `${n}.json`), 'utf8'))

let warnOld = 0
let warnNew = 0
for (let n = 1; n <= 18; n++) {
  const base = parseScreenshot(read(n * 2 - 1))
  const adv = parseScreenshot(read(n * 2))
  const merged = mergeParsed(base, adv)

  const sec = {}
  for (const s of base.sections) if (s.totals) sec[s.team] = s.totals
  const firstTeam = base.sections[0] ? base.sections[0].team : '-'
  const top = base.meta.kills
  const redSum = merged.players.filter((p) => p.team === 'red').reduce((s, p) => s + (p.kills || 0), 0)
  const blueSum = merged.players.filter((p) => p.team === 'blue').reduce((s, p) => s + (p.kills || 0), 0)

  const oldOk = top ? redSum === top.a && blueSum === top.b : true
  const killWarn = merged.warnings.filter((w) => w.includes('击杀'))
  if (!oldOk) warnOld++
  if (killWarn.length) warnNew++

  console.log(
    `局${String(n).padStart(2)} 首行=${firstTeam === 'blue' ? '胜方' : '败方'} 顶部=${top ? top.a + '/' + top.b : '-'} ` +
      `阵营行败/胜=${sec.red ? sec.red.kills : '?'}/${sec.blue ? sec.blue.kills : '?'} ` +
      `选手合计败/胜=${redSum}/${blueSum} 旧判定=${oldOk ? 'OK' : '误报'}`
  )
  killWarn.forEach((w) => console.log('     ⚠ ' + w))
}
console.log(`\n旧逻辑误报 ${warnOld}/18 局，新逻辑报警 ${warnNew}/18 局`)
