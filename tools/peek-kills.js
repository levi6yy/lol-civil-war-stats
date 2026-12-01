// 单局核对：打印阵营行、顶部比分、选手合计，可指定用哪份 OCR 结果
// 用法: node tools/peek-kills.js 15 [cache|srv]
const fs = require('fs')
const path = require('path')
const { parseScreenshot, mergeParsed } = require('../electron/parser')

const n = Number(process.argv[2] || 15)
const src = process.argv[3] || 'cache'

function load(idx) {
  if (src === 'srv') {
    const all = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shots', 'ocr_srv_all.json'), 'utf8'))
    return all.results[idx - 1]
  }
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shots', 'ocr-cache', `${idx}.json`), 'utf8'))
}

const base = parseScreenshot(load(n * 2 - 1))
const adv = parseScreenshot(load(n * 2))
const merged = mergeParsed(base, adv)

console.log(`局${n}（${src}）顶部比分 =`, base.meta.kills)
base.sections.forEach((s, i) => {
  console.log(`  section[${i}] team=${s.team} 人数=${s.playerCount} rawHeader=${JSON.stringify(s.rawHeader)} totals=${JSON.stringify(s.totals)}`)
})
console.log('  选手：', merged.players.map((p) => `${p.team}:${p.name}(${p.kills})`).join(' '))
console.log('  警告：', merged.warnings.filter((w) => w.includes('击杀')))
