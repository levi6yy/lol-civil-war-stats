// 选手娱乐化标签：吃排行榜的聚合数据，输出 2~4 个能体现打法特点的小标签
// 纯前端计算，不写库、不影响评分，只做展示

function num(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * @param {object} row ranking() 返回的一行（games / win_rate / avg_score / avg_kda ...）
 * @returns {string[]} 2~4 个标签，权重高的在前
 */
export function playerTags(row = {}) {
  const games = num(row.games) || 0
  const winRate = num(row.win_rate)
  const score = num(row.avg_score)
  const kda = num(row.avg_kda)
  const kills = num(row.avg_kills)
  const deaths = num(row.avg_deaths)
  const assists = num(row.avg_assists)
  const part = num(row.avg_participation)
  const dmgRatio = num(row.avg_damage_ratio)
  const tankRatio = num(row.avg_tank_ratio)
  const dmgConv = num(row.avg_damage_conversion)
  const tankConv = num(row.avg_tank_conversion)
  const gold = num(row.avg_gold)
  const ward = num(row.avg_ward_per_min)
  const mvp = num(row.mvp_count) || 0

  const picks = []
  const push = (tag, weight) => picks.push({ tag, weight })

  // 场次太少时先提醒一句，避免 1~2 场的高分被当成真实水平
  if (games > 0 && games < 5) push('样本不足', 99)

  // 综合评分
  if (score != null) {
    if (score >= 8.8) push('S级怪物', 97)
    else if (score >= 8.0) push('评分收割机', 85)
    else if (score >= 7.2) push('稳定输出', 60)
    else if (score <= 4.0) push('快乐电竞代表', 79)
    else if (score <= 5.0) push('重在参与', 57)
  }

  // 胜率（至少 3 场才有意义）
  if (games >= 3 && winRate != null) {
    if (winRate >= 70) push('上分密码', 93)
    else if (winRate >= 60) push('胜利女神眷顾', 71)
    else if (winRate <= 30) push('逆风局局长', 89)
    else if (winRate <= 45) push('苦情剧主角', 63)
  }

  // KDA
  if (kda != null) {
    if (kda >= 6) push('KDA精算师', 87)
    else if (kda >= 4.5) push('生存大师', 62)
    else if (kda <= 1.5) push('莽夫本莽', 85)
    else if (kda <= 2.2) push('敢死队队长', 61)
  }

  // 击杀 / 助攻 / 死亡
  if (kills != null && kills >= 8) push('人头收割机', 81)
  if (assists != null && assists >= 12) push('助攻小天使', 76)
  if (deaths != null && deaths >= 6) push('死亡如风', 83)
  if (deaths != null && deaths <= 1.8) push('惜命如金', 66)

  // 参团
  if (part != null) {
    if (part >= 70) push('团战发动机', 78)
    else if (part <= 40) push('独狼带线', 75)
    else if (part <= 50) push('单机游戏选手', 58)
  }

  // 伤害 / 承伤
  if (dmgRatio != null) {
    if (dmgRatio >= 30) push('移动炮台', 77)
    else if (dmgRatio <= 15) push('隐身术大师', 72)
  }
  if (tankRatio != null && tankRatio >= 30) push('人形城墙', 77)
  if (dmgConv != null) {
    if (dmgConv >= 1.8) push('经济变现大师', 74)
    else if (dmgConv <= 0.9) push('打钱不打人', 73)
  }
  // 承伤差（承伤占比 − 经济占比，百分点）：上单/打野常在 +5 以上，C 位常为负
  if (tankConv != null) {
    if (tankConv >= 6) push('铁血前排', 70)
    else if (tankConv <= -6) push('纸片人前排', 69)
  }

  // 经济
  if (gold != null) {
    if (gold >= 18000) push('富可敌国', 67)
    else if (gold <= 9000) push('吃土型选手', 65)
  }

  // 视野
  if (ward != null) {
    if (ward >= 1) push('插眼狂魔', 73)
    else if (ward <= 0.2) push('视野盲区', 60)
  }

  // MVP 占比
  if (games >= 2 && mvp / games >= 0.5) push('MVP常客', 90)

  picks.sort((a, b) => b.weight - a.weight)
  const tags = picks.slice(0, 4).map((p) => p.tag)

  // 特征不明显的人也要有 2 个标签兜底
  const fallbacks = ['稳健打工仔', '潜力股', '普通玩家代表', '摸鱼派掌门']
  for (const f of fallbacks) {
    if (tags.length >= 2) break
    if (!tags.includes(f)) tags.push(f)
  }
  return tags.slice(0, 4)
}
