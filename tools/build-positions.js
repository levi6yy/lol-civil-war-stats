// 生成 electron/champion-positions.js：英雄 -> 各位置出场占比（离线数据）
// 数据源：op.gg 英雄分位置数据 + 腾讯官方英雄列表（heroId -> 中文名）
// 用法: node tools/build-positions.js
const fs = require('fs')
const path = require('path')

const OUT = path.join(__dirname, '..', 'electron', 'champion-positions.js')

const POS_KEYS = { TOP: '上单', JUNGLE: '打野', MID: '中单', ADC: 'ADC', SUPPORT: '辅助' }

async function main() {
  const heroes = await (await fetch('https://game.gtimg.cn/images/lol/act/img/js/heroList/hero_list.js')).json()
  const stats = await (await fetch('https://lol-api-champion.op.gg/api/global/champions/ranked?region=global&tier=all')).json()

  // heroId -> 中文名（gtimg 的 title 字段才是英雄名，name 是称号）
  const id2cn = {}
  for (const h of heroes.hero) id2cn[String(h.heroId)] = h.title

  const map = {}
  const missing = []
  for (const c of stats.data) {
    const cn = id2cn[String(c.id)]
    if (!cn) {
      missing.push(c.id)
      continue
    }
    const dist = {}
    let total = 0
    for (const p of c.positions || []) {
      const key = POS_KEYS[p.name]
      if (!key) continue
      const rate = p.stats?.role_rate || 0
      dist[key] = rate
      total += rate
    }
    if (!total) continue
    // 归一化到 0~1，保留三位小数
    const norm = {}
    for (const [k, v] of Object.entries(dist)) norm[k] = Math.round((v / total) * 1000) / 1000
    map[cn] = norm
  }

  // 个别英雄 op.gg 没有分位置数据，手工补上常见定位
  Object.assign(map, { '奥瑞利安·索尔': { 中单: 1 } })

  const list = `// 英雄联盟英雄分位置出场占比（离线内置，用于识别后自动分配位置）
// 数据来源：op.gg 分位置统计 + 腾讯官方英雄 id 对照，生成脚本 tools/build-positions.js
// 结构: 英雄中文名 -> { 上单/打野/中单/ADC/辅助: 占比 0~1 }
export default ${JSON.stringify(map, null, 2)}
`
  fs.writeFileSync(OUT, list, 'utf8')

  // 与我们自己的英雄库对一下，看缺哪些
  const champs = require('../electron/champions-data')
  const names = champs.map((x) => x[0])
  const lack = names.filter((n) => !map[n])
  console.log(`生成 ${Object.keys(map).length} 个英雄的位置数据 -> ${path.basename(OUT)}`)
  console.log(`op.gg 中无法映射到中文名的 id: ${missing.length}`)
  console.log(`英雄库 ${names.length} 个，缺位置数据 ${lack.length} 个：${lack.join('、')}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
