// 位置差距保留比例扫描：posKeep 越大，五个位置均分差越大
const fs = require('fs')
const path = require('path')

const src = process.argv[2] || path.join(__dirname, '..', 'shots', 'data-audit', 'civilwar.db')
const dir = path.join(__dirname, '..', 'shots', 'data-keep')
fs.mkdirSync(dir, { recursive: true })

;(async () => {
  const db = require('../electron/db')
  for (const keep of [0, 0.15, 0.2, 0.3, 0.45]) {
    fs.copyFileSync(src, path.join(dir, 'civilwar.db'))
    await db.init(dir)
    await db.recalibrate({ posKeep: keep })
    const info = db.scoringInfo()
    const rows = db.ranking({ metric: 'avg_score', order: 'desc' })
    const top = rows.filter((r) => r.games >= 4)
    const at = (n) => {
      const i = top.findIndex((r) => String(r.name).includes(n))
      return i < 0 ? '无' : `${top[i].avg_score}(第${i + 1})`
    }
    console.log(
      `keep ${keep} | 位置 ${info.byPos.map((p) => p.position + ':' + p.avg_score).join(' ')} | 目标 ${JSON.stringify(info.targetByPos)}`
    )
    console.log(`        化气丸 ${at('化气丸')} 皮克斯 ${at('皮克斯')} 吨吨 ${at('吨吨')} 天堂 ${at('天堂')}`)
    db.closeDb()
  }
})()
