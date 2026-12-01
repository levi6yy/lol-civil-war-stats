// OCR 模型效果评估：同一套解析器分别吃「mobile 模型」和「server 模型」的 OCR 结果，
// 统计每局选手数、缺失单元格、警告数、英雄填充数，看哪个更全。
// 用法: node tools/ocr_eval_parse.js
const fs = require('fs')
const path = require('path')
const { parseScreenshot, mergeParsed } = require('../electron/parser')

const ROOT = path.join(__dirname, '..')
const CACHE = path.join(ROOT, 'shots', 'ocr-cache') // mobile（v3）结果
const SRV = path.join(ROOT, 'shots', 'ocr_srv_all.json') // server（v5 rec）结果

const mobile = {}
for (const f of fs.readdirSync(CACHE)) {
  if (!/^\d+\.json$/.test(f)) continue
  const i = Number(f.replace('.json', ''))
  mobile[i] = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))
}

const srvAll = JSON.parse(fs.readFileSync(SRV, 'utf8'))
const server = {}
srvAll.results.forEach((r, idx) => {
  server[idx + 1] = r
})

function evalPair(set, n) {
  const base = set[n * 2 - 1]
  const adv = set[n * 2]
  if (!base) return null
  const pb = parseScreenshot(base)
  const pa = adv ? parseScreenshot(adv) : null
  const merged = mergeParsed(pb, pa)
  const players = merged.players || []
  let missing = 0
  let champ = 0
  for (const p of players) {
    missing += (p.missing || []).length
    if (p.champion_name) champ++
  }
  return {
    players: players.length,
    missing,
    champ,
    warnings: (merged.warnings || []).length
  }
}

const rows = []
for (let n = 1; n <= 18; n++) {
  const a = evalPair(mobile, n)
  const b = evalPair(server, n)
  if (!a || !b) continue
  rows.push({ n, a, b })
}

function sum(key, side) {
  return rows.reduce((s, r) => s + r[side][key], 0)
}
function cnt(key, side, cond) {
  return rows.reduce((s, r) => s + (cond(r[side][key]) ? 1 : 0), 0)
}

console.log('局  手机端(选手/缺/警告)    server端(选手/缺/警告)')
for (const r of rows) {
  const f = (o) => `${o.players}/${o.missing}/${o.warnings}`
  const flag = r.b.missing < r.a.missing ? '  ← 更全' : r.b.missing > r.a.missing ? '  ← 更差' : ''
  console.log(
    `${String(r.n).padStart(2)}  ${f(r.a).padEnd(18)}  ${f(r.b).padEnd(18)}${flag}`
  )
}
console.log('\n合计：')
console.log(`  mobile : 选手 ${sum('players', 'a')}  缺失单元格 ${sum('missing', 'a')}  警告 ${sum('warnings', 'a')}`)
console.log(`  server : 选手 ${sum('players', 'b')}  缺失单元格 ${sum('missing', 'b')}  警告 ${sum('warnings', 'b')}`)
console.log(`  满 10 人的局数  mobile ${cnt('players', 'a', (v) => v >= 10)}/18   server ${cnt('players', 'b', (v) => v >= 10)}/18`)
