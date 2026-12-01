// 校验「评分调参」两项参数：位置差距保留比例 / 胜负系数
// 用法：node tools/test-tuning.js [备份db]
const fs = require('fs')
const path = require('path')
const os = require('os')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tune-'))
fs.copyFileSync(src, path.join(tmpDir, 'civilwar.db'))
process.env.CIVILWAR_DATA_DIR = tmpDir

const db = require('../electron/db')

function show(tag) {
  const info = db.scoringInfo()
  const parts = (info.byPos || []).map((x) => `${x.position} ${x.avg_score}`).join(' | ')
  console.log(`\n== ${tag}`)
  console.log('  五位置均分：', parts)
  console.log('  极差：', (Math.max(...info.byPos.map((x) => x.avg_score)) - Math.min(...info.byPos.map((x) => x.avg_score))).toFixed(2),
    '| 全库均分：', info.overall.avg_score, '| win_delta：', info.win_delta)
  const rows = db.ranking({ metric: 'avg_score', order: 'desc', season: 'all', minGames: 4 })
  console.log('  前 6：', rows.slice(0, 6).map((r, i) => `${i + 1}.${r.name} ${r.avg_score}`).join('  '))
  const cq = rows.find((r) => String(r.name || '').includes('化气丸'))
  if (cq) console.log('  化气丸：', cq.avg_score, '第', rows.indexOf(cq) + 1)
}

;(async () => {
  await db.init(tmpDir)
  show('默认（应等同 1.4.2：保留 30% / ±8%）')

  const cases = [
    { posKeep: 0, winMod: 0.08, tag: '保留 0%（五位置完全拉平）' },
    { posKeep: 1, winMod: 0.08, tag: '保留 100%（还原旧版差距）' },
    { posKeep: 0.3, winMod: 0, tag: '胜负系数 0%' },
    { posKeep: 0.3, winMod: 0.15, tag: '胜负系数 ±15%' }
  ]
  for (const c of cases) {
    db.recalibrate({ posKeep: c.posKeep, winMod: c.winMod })
    show(c.tag)
  }
  // 落库检查
  const s = db.getSettings ? db.getSettings() : null
  if (s) console.log('\nsettings.scoring_tuning =', JSON.stringify(s.scoring_tuning))
  console.log('settings.pos_calib.pos_keep/win_delta =', (() => {
    const p = s && s.pos_calib
    return p ? `${p.pos_keep} / ${p.win_delta}` : 'n/a'
  })())

  db.closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})().catch((e) => {
  console.error('失败:', e)
  process.exit(1)
})
