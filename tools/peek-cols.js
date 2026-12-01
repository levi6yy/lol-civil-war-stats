// 排查插眼列：打印某张截图识别到的表头列、每行原始文本
// 用法: node tools/peek-cols.js 2
const fs = require('fs')
const path = require('path')
const { parseScreenshot } = require('../electron/parser')

const n = Number(process.argv[2] || 2)
const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shots', 'ocr-cache', `${n}.json`), 'utf8'))
const p = parseScreenshot(d)

for (const s of p.sections) {
  console.log(`\n== 阵营 ${s.team}  表头列：`)
  s.headerCols.forEach((c) => console.log(`   ${c.key.padEnd(14)} x=${c.x.toFixed(1)} «${c.text}»`))
}
console.log('\n每行原始文本（只看插眼附近）：')
for (const pl of p.players) {
  console.log(`  ${pl.name_text.slice(0, 16).padEnd(18)} ward=${JSON.stringify(pl.raw.ward)} participation=${JSON.stringify(pl.raw.participation)} taken=${JSON.stringify(pl.raw.damage_taken)} score=${JSON.stringify(pl.raw.score)}`)
}

console.log('\n表头行附近的原始块（y < 160）：')
d.blocks
  .filter((b) => b.y < 165 && b.y > 100)
  .sort((a, b) => a.x - b.x)
  .forEach((b) => console.log(`   y=${b.y.toFixed(1)} x=${b.x.toFixed(1)} «${b.text}»`))
