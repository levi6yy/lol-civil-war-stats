// 文字录入解析自测：node tools/test-text-parse.js
const { parseText } = require('../electron/text-parser')
const championData = require('../electron/champions-data')

const champions = championData.map(([champion_name, alias]) => ({ champion_name, alias }))

const sample = `**对局信息**
对局时间：11-29 23:29
比赛时长：25分钟
败方击杀：17
胜方击杀：28

| 阵营 | 选手 | 英雄 | 位置 | 击杀 | 死亡 | 助攻 | 金钱 | 英雄伤害 | 承受伤害 | 参团率 | 插眼 | 评价 | MVP |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 败方 | dyuzz#25468 | 阿卡丽 | 上单 | 3 | 7 | 3 | 9,350 | 13.7k | 20100 | 35.3% | 10 | 7.7 | |
| 败方 | 喝水时咂咂咂 | 剑魔 | 打野 | 1 | 3 | 7 | 5.93k | 2.9k | 11.2k | 47.1 | 29 | 6.2 | |
| 败方 | 很老很急悄的俏皮 | EZ | 中单 | 2 | 2 | 7 | 8380 | 5200 | 16900 | 52.9 | 6 | 9.9 | 1 |
| 败方 | 世界第一上单 | 发条魔灵 | ADC | 2 | 10 | 7 | 8100 | 17000 | 22300 | 52.9 | 10 | 6.0 | |
| 败方 | 是小阿妄啊 | 诺手 | 辅助 | 9 | 6 | 2 | 11380 | 13800 | 20500 | 64.7 | 8 | 9.5 | |
| 胜方 | 小许小许以身相许 | 寒冰射手 | 上单 | 4 | 5 | 4 | 7580 | 11700 | | | | 5.5 | |
| 胜方 | 痴心瘾 | 亚索 | 打野 | 7 | 4 | 10 | 12810 | 17000 | | | | 12.1 | |
| 胜方 | 沉言化气丸 | 李青 | 中单 | 9 | 1 | 8 | 10590 | 22300 | | | | 14.1 | 1 |
| 胜方 | 挽月华 | 伊泽瑞尔 | ADC | 4 | 5 | 9 | 13140 | 12700 | | | | 8.9 | |
| 胜方 | 半打西瓜 | 蕾欧娜 | 辅助 | 4 | 2 | 12 | 7890 | 12900 | | | | 8.6 | |

以上是本局 10 位选手的数据。`

const r = parseText(sample, champions)
console.log('ok:', r.ok, '| 时间:', r.match_time, '| 时长:', r.duration, '| 比分:', r.team_red_kills, ':', r.team_blue_kills)
console.log('人数:', r.players.length, '| 败/胜:', r.players.filter((p) => p.team === 'red').length, '/', r.players.filter((p) => p.is_win).length)
for (const p of r.players) {
  console.log(
    [p.team === 'red' ? '败' : '胜', p.name.padEnd(9, ' '), (p.tag || '-').padEnd(6, ' '), (p.champion_name || '×').padEnd(6, ' '),
      (p.position || '×').padEnd(3, ' '), `${p.kills}/${p.deaths}/${p.assists}`.padEnd(7, ' '), p.gold, p.damage, p.damage_taken,
      p.participation, p.ward, p.score, p.is_mvp ? 'MVP' : '', p.missing.length ? '缺:' + p.missing.join(',') : ''].join(' | ')
  )
}
console.log('警告:', r.warnings)
