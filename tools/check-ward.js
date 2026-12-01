// 全量检查插眼（以及所有漏识别格）补识别效果：18 局高阶图跑一遍，统计填回率与数值分布
// 用法: node tools/check-ward.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { parseScreenshot, collectMissingCells, applyCellResults } = require('../electron/parser')

const ROOT = path.join(__dirname, '..')
const py = path.join(ROOT, 'python-runtime', 'python.exe')

let totalWard = 0
let missWard = 0
let filledWard = 0
const values = []
const rows = []

for (let n = 1; n <= 18; n++) {
  const idx = n * 2 // 高阶图
  const img = path.join(ROOT, '战绩图', `${idx}.png`)
  const ocr = JSON.parse(fs.readFileSync(path.join(ROOT, 'shots', 'ocr-cache', `${idx}.json`), 'utf8'))
  const parsed = parseScreenshot(ocr)
  const before = parsed.players.map((p) => p.ward)
  const targets = collectMissingCells(parsed, img, ocr.width)
  let filled = 0
  if (targets.length) {
    const req = path.join(os.tmpdir(), `rects-${process.pid}-${n}.json`)
    fs.writeFileSync(req, JSON.stringify(targets), 'utf8')
    const r = spawnSync(py, [path.join(ROOT, 'ocr', 'ocr_main.py'), '--rects', req], { encoding: 'utf8' })
    try {
      const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
      filled = applyCellResults(parsed, out.cells || [])
    } catch (e) {
      console.log(`局${n} 补识别失败: ${e.message}`)
    }
    fs.unlinkSync(req)
  }
  const after = parsed.players.map((p) => p.ward)
  const missBefore = before.filter((v) => v == null).length
  const missAfter = after.filter((v) => v == null).length
  totalWard += before.length
  missWard += missBefore
  filledWard += missBefore - missAfter
  after.forEach((v) => v != null && values.push(v))
  rows.push(`局${String(n).padStart(2)} 行数=${before.length} 缺=${missBefore}→${missAfter} 值=${after.join(',')}`)
}
console.log(rows.join('\n'))
console.log(`\n插眼格共 ${totalWard} 个，原缺 ${missWard}，补回 ${filledWard}，仍缺 ${missWard - filledWard}`)
const weird = values.filter((v) => v < 0 || v > 80)
console.log(`数值范围 ${Math.min(...values)}~${Math.max(...values)}，异常值(>80) ${weird.length} 个`)
