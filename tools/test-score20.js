const m = require('../electron/metrics')
const cc = require('../electron/champion-classes')
m.setChampionClassResolver(cc.classOf)
const mk = (team, name, pos, k, d, a, gold, dmg, tank, part, ward) => ({ team, is_win: team === 'blue', position: pos, champion_name: name, kills: k, deaths: d, assists: a, gold, damage: dmg, damage_taken: tank, participation: part, ward })
const players = [
  mk('red','安蓓萨','ADC',9,12,7,10340,19700,24100,59.3,24),
  mk('red','德莱厄斯','上单',8,4,3,11010,17800,18600,40.7,8),
  mk('red','洛克','中单',5,6,7,12980,21400,23700,44.4,9),
  mk('red','黛安娜','辅助',3,12,5,7530,17300,25600,29.6,7),
  mk('red','扎克','打野',2,9,5,7390,9900,32300,25.9,2),
  mk('blue','永恩','中单',12,4,14,15260,34600,22200,60.5,30),
  mk('blue','拉克丝','辅助',10,6,17,10510,23400,12200,62.8,8),
  mk('blue','内瑟斯','上单',4,5,5,10040,12500,20100,20.9,9),
  mk('blue','易','打野',11,4,5,12110,13900,19700,37.2,6),
  mk('blue','斯维因','ADC',6,8,17,12200,23800,34700,53.5,6)
]
const out = m.computeMatchMetrics(players, null, { duration: 25 })
out.sort((a,b)=>a.match_rank-b.match_rank).forEach(p=>{
  const d = p.score_detail.dims
  console.log(`${p.match_rank}. ${p.champion_name}(${p.position}) 总分=${p.comprehensive_score} ${p.grade} | 伤害线${d.damage.score} 经济线${d.economy.score} 作战线${d.combat.score} 视野线${d.vision.score} | 修正 win${p.score_detail.mods.win} dur${p.score_detail.mods.duration} hero:${p.score_detail.mods.hero} | 标签 ${p.tags.join('/')}`)
})
console.log('对照：辅助分钟经济阈值反向测试', m.scoreIndicator(250,'goldPerMin','辅助'), m.scoreIndicator(450,'goldPerMin','辅助'))
console.log('评级边界', [9.1,8.5,7.0,5.0,3.0,2.9].map(v=>v+':'+m.gradeOf(v).letter).join(' '))

