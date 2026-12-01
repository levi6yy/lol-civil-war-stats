// 生成漏识别单元格的补识别请求，并直接调 Python 跑一遍，看每个格子识别成什么
// 用法: node tools/test-rects.js 2
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { parseScreenshot, collectMissingCells, applyCellResults } = require('../electron/parser')

const n = Number(process.argv[2] || 2)
const ROOT = path.join(__dirname, '..')
const img = path.join(ROOT, '战绩图', `${n}.png`)
const ocr = JSON.parse(fs.readFileSync(path.join(ROOT, 'shots', 'ocr-cache', `${n}.json`), 'utf8'))
const parsed = parseScreenshot(ocr)

const targets = collectMissingCells(parsed, img, ocr.width)
console.log(`漏识别 ${targets.length} 格：`)
const byKey = {}
targets.forEach((t) => (byKey[t.key] = (byKey[t.key] || 0) + 1))
console.log('  按列统计：', byKey)

const req = path.join(os.tmpdir(), `rects-${Date.now()}.json`)
fs.writeFileSync(req, JSON.stringify(targets), 'utf8')
const py = path.join(ROOT, 'python-runtime', 'python.exe')
const r = spawnSync(py, [path.join(ROOT, 'ocr', 'ocr_main.py'), '--rects', req], { encoding: 'utf8' })
const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
console.log(`\n补识别返回 ${out.cells.length} 格：`)
out.cells.forEach((c) => console.log(`   ${c.id.padEnd(18)} text=${JSON.stringify(c.text)} score=${c.score.toFixed(3)}`))
const filled = applyCellResults(parsed, out.cells)
console.log(`\n写回 ${filled} 格`)
fs.unlinkSync(req)
