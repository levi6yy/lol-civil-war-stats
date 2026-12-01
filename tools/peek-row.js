// 打印某张截图里阵营标题行的原始文本块（用于排查总击杀没解析出来）
// 用法: node tools/peek-row.js 1
const fs = require('fs')
const path = require('path')

const n = Number(process.argv[2] || 1)
const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shots', 'ocr-cache', `${n}.json`), 'utf8'))
const blocks = d.blocks.filter((b) => b.text.includes('胜方') || b.text.includes('败方'))
for (const h of blocks) {
  console.log(`\n${h.text}  (y=${h.y.toFixed(1)})`)
  d.blocks
    .filter((b) => Math.abs(b.y - h.y) < 22)
    .sort((a, b) => a.x - b.x)
    .forEach((b) => console.log(`   y=${b.y.toFixed(1)} x=${b.x.toFixed(1)}  «${b.text}»`))
}
