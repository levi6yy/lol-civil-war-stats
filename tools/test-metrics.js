// 新评分引擎自测：node tools/test-metrics.js
const { computeMatchMetrics } = require('../electron/metrics')

const players = [
  { team: 'red', position: '上单', kills: 3, deaths: 7, assists: 3, gold: 9350, damage: 13700, damage_taken: 20100, participation: 35.3, ward: 10, name: 'dyuzz' },
  { team: 'red', position: '打野', kills: 1, deaths: 3, assists: 7, gold: 5930, damage: 2900, damage_taken: 11200, participation: 47.1, ward: 29, name: '喝水时咂咂咂' },
  { team: 'red', position: '中单', kills: 2, deaths: 2, assists: 7, gold: 8380, damage: 5200, damage_taken: 16900, participation: 52.9, ward: 6, name: '很老很急悄的俏皮' },
  { team: 'red', position: 'ADC', kills: 2, deaths: 10, assists: 7, gold: 8100, damage: 17000, damage_taken: 22300, participation: 52.9, ward: 10, name: '世界第一上单' },
  { team: 'red', position: '辅助', kills: 9, deaths: 6, assists: 2, gold: 11380, damage: 13800, damage_taken: 20500, participation: 64.7, ward: 8, name: '是小阿妄啊' },
  { team: 'blue', position: '上单', kills: 4, deaths: 5, assists: 4, gold: 7580, damage: 11700, damage_taken: null, participation: null, ward: null, name: '小许小许以身相许' },
  { team: 'blue', position: '打野', kills: 7, deaths: 4, assists: 10, gold: 12810, damage: 17000, damage_taken: null, participation: null, ward: null, name: '痴心瘾' },
  { team: 'blue', position: '中单', kills: 9, deaths: 1, assists: 8, gold: 10590, damage: 22300, damage_taken: null, participation: null, ward: null, name: '沉言化气丸' },
  { team: 'blue', position: 'ADC', kills: 4, deaths: 5, assists: 9, gold: 13140, damage: 12700, damage_taken: null, participation: null, ward: null, name: '挽月华' },
  { team: 'blue', position: '辅助', kills: 4, deaths: 2, assists: 12, gold: 7890, damage: 12900, damage_taken: null, participation: null, ward: null, name: '半打西瓜' }
]

const out = computeMatchMetrics(players.map((p) => ({ ...p })), null, { duration: 25 })
for (const p of out) {
  console.log(
    [
      p.team === 'blue' ? '胜' : '败',
      (p.position || '-').padEnd(3, ' '),
      (p.name || '').padEnd(9, ' '),
      'score',
      String(p.comprehensive_score).padEnd(5, ' '),
      'rk' + p.match_rank,
      '| 伤转',
      p.damage_conversion,
      '经济兑现',
      p.economy_rate,
      '分钟伤害',
      p.damage_per_min,
      '承伤占比',
      p.tank_ratio,
      'KDA',
      p.kda_factor,
      '参团',
      p.participation,
      '| 模板',
      p.score_detail.template,
      p.score_detail.scope,
      '| 标签',
      (p.tags || []).join('、')
    ].join(' ')
  )
}

// 检查归一化是否真的在同位置内（2 人时为 0/100 互补）
const mid = out.filter((p) => p.position === '中单')
console.log('\n中单两人评分应互补（其余维度缺失时）：', mid.map((p) => p.comprehensive_score))
console.log('中单评分明细示例:', JSON.stringify(mid[0].score_detail.items))
