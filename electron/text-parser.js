// 文字录入解析器：把 AI（或人工）按固定格式写出的文本解析成与 OCR 解析一致的结构
// 设计原则：宽容解析 —— 容忍 markdown 表格、全角符号、k/万 单位、缺列、乱序

const POSITION_MAP = {
  上单: '上单',
  上: '上单',
  top: '上单',
  对抗路: '上单',
  打野: '打野',
  野: '打野',
  jg: '打野',
  jungle: '打野',
  中单: '中单',
  中: '中单',
  mid: '中单',
  中路: '中单',
  下路: 'ADC',
  adc: 'ADC',
  ad: 'ADC',
  bot: 'ADC',
  射手: 'ADC',
  辅助: '辅助',
  辅: '辅助',
  sup: '辅助',
  support: '辅助'
}

const HEADER_KEYS = [
  { key: 'team', re: /^(阵营|队伍|方|team|结果|胜负)$/i },
  { key: 'name', re: /(选手|id|名字|玩家|昵称|召唤师|name|player)/i },
  { key: 'champion', re: /(英雄|champion)/i },
  { key: 'position', re: /(位置|分路|路线|position|lane|role)/i },
  { key: 'kills', re: /^(击杀|杀|k|kills)$/i },
  { key: 'deaths', re: /^(死亡|死|d|deaths)$/i },
  { key: 'assists', re: /^(助攻|助|a|assists)$/i },
  { key: 'kda', re: /^(kda|k\/d\/a|战绩)$/i },
  { key: 'gold', re: /(金钱|经济|金币|gold|g$)/i },
  { key: 'damage_taken', re: /(承受|承伤|taken)/i },
  { key: 'damage', re: /(伤害|输出|damage)/i },
  { key: 'participation', re: /(参团|参与|kill participation|kp)/i },
  { key: 'ward', re: /(插眼|视野|眼|ward|vision)/i },
  { key: 'score', re: /(评价|评分|得分|score|grade)/i },
  { key: 'mvp', re: /^(mvp|svp|最佳)$/i }
]

const META_KEYS = [
  { key: 'match_time', re: /^(对局时间|比赛时间|时间|日期|match time|time)$/i },
  { key: 'duration', re: /^(比赛时长|时长|持续时间|duration)$/i },
  { key: 'red_kills', re: /^(败方击杀|败方总击杀|红方击杀)$/ }
]

function cleanCell(s) {
  return String(s == null ? '' : s)
    .replace(/\u00a0/g, ' ')
    .replace(/^[*`_\s]+|[*`_\s]+$/g, '')
    .replace(/^["“”']|["“”']$/g, '')
    .trim()
}

/** 数值清洗：9,350 / 9.35k / 1.2万 / 35.3% / — / 未知 → number | null */
function toNumber(raw) {
  if (raw == null) return null
  let s = cleanCell(raw).replace(/,/g, '').replace(/\s+/g, '')
  if (!s) return null
  if (/^(—|-|－|--|未知|无|空|null|none|\/|n\/a)$/i.test(s)) return null
  s = s.replace(/%$/, '')
  let mul = 1
  if (/[kK]$/.test(s)) {
    mul = 1000
    s = s.slice(0, -1)
  } else if (/[wW]$/.test(s)) {
    mul = 10000
    s = s.slice(0, -1)
  } else if (/万$/.test(s)) {
    mul = 10000
    s = s.slice(0, -1)
  }
  const n = Number(s)
  if (isFinite(n)) return Math.round(n * mul * 100) / 100
  // "25分钟" / "25 min" / "12分30秒" 之类：取开头的数字
  const m2 = s.match(/^(-?\d+(?:\.\d+)?)/)
  if (m2) return Math.round(Number(m2[1]) * mul * 100) / 100
  return null
}

function toPercent(raw) {
  const n = toNumber(raw)
  if (n == null) return null
  // 0.353 → 35.3 的写法兼容
  if (n > 0 && n < 1 && /\./.test(String(raw))) return Math.round(n * 1000) / 10
  return n
}

function toScore(raw) {
  return toNumber(String(raw == null ? '' : raw).replace(/\s/g, ''))
}

function toKDA(raw) {
  const s = cleanCell(raw)
  const m = s.match(/(\d+)\s*[/／\-:：]\s*(\d+)\s*[/／\-:：]\s*(\d+)/)
  if (!m) return null
  return { kills: Number(m[1]), deaths: Number(m[2]), assists: Number(m[3]) }
}

function toPosition(raw) {
  const s = cleanCell(raw).toLowerCase().replace(/\s/g, '')
  if (!s) return null
  if (POSITION_MAP[s]) return POSITION_MAP[s]
  for (const k of Object.keys(POSITION_MAP)) {
    if (s.includes(k)) return POSITION_MAP[k]
  }
  return null
}

function toTeam(raw, fallback = null) {
  const s = cleanCell(raw)
  if (!s) return fallback
  if (/败|红|red|负|输|lose|lost/i.test(s)) return 'red'
  if (/胜|蓝|blue|win|赢/i.test(s)) return 'blue'
  return fallback
}

function toMvp(raw) {
  const s = cleanCell(raw)
  if (!s) return 0
  return /^(1|是|√|✓|yes|true|mvp|svp|最佳)$/i.test(s) ? 1 : 0
}

/** 拆分一行表格：优先 | ，其次 tab，其次 2+ 空格 */
function splitRow(line) {
  let s = line.trim()
  if (!s) return []
  s = s.replace(/^\|/, '').replace(/\|$/, '')
  if (s.includes('|')) return s.split('|').map(cleanCell)
  if (s.includes('\t')) return s.split('\t').map(cleanCell)
  if (/\s{2,}/.test(s)) return s.split(/\s{2,}/).map(cleanCell)
  return [cleanCell(s)]
}

function looksLikeSeparator(cells) {
  return cells.length > 0 && cells.every((c) => !c || /^:?-{2,}:?$/.test(c.replace(/\s/g, '')))
}

/** 表头行 → 列映射 [{ index, key }] */
function mapHeader(cells) {
  const out = []
  cells.forEach((raw, index) => {
    const t = cleanCell(raw).replace(/\s+/g, '')
    if (!t) return
    let hit = null
    // 先精确类判断，避免「英雄伤害」被「英雄」、「承受伤害」被「伤害」抢走
    if (/(承受|承伤|taken)/i.test(t)) hit = 'damage_taken'
    else if (/(参团|参与)/.test(t)) hit = 'participation'
    else if (/(插眼|视野|ward|vision)/i.test(t)) hit = 'ward'
    else if (/(评价|评分|得分|score|grade)/i.test(t)) hit = 'score'
    else if (/(伤害|输出|damage)/i.test(t)) hit = 'damage'
    else if (/^(英雄|英雄名|英雄名称|使用英雄|champion)$/i.test(t)) hit = 'champion'
    else if (/(位置|分路|路线|position|lane|role)/i.test(t)) hit = 'position'
    else if (/(阵营|队伍|team|胜负)/i.test(t)) hit = 'team'
    else if (/(选手|玩家|昵称|召唤师|player)/i.test(t) || /^id$/i.test(t) || /(名字)/.test(t)) hit = 'name'
    else if (/(金钱|经济|金币|gold)/i.test(t)) hit = 'gold'
    else if (/^(kda|k\/d\/a|战绩)$/i.test(t)) hit = 'kda'
    else if (/^(击杀|杀|kills)$/i.test(t)) hit = 'kills'
    else if (/^(死亡|死|deaths)$/i.test(t)) hit = 'deaths'
    else if (/^(助攻|助|assists)$/i.test(t)) hit = 'assists'
    else if (/^(mvp|svp|最佳)$/i.test(t)) hit = 'mvp'
    if (!hit) {
      for (const h of HEADER_KEYS) {
        if (h.re.test(t)) {
          hit = h.key
          break
        }
      }
    }
    if (hit) out.push({ index, key: hit })
  })
  return out
}

function buildChampionIndex(champions) {
  const exact = new Map()
  const alias = new Map()
  for (const c of champions || []) {
    const name = c.champion_name || c.name
    if (!name) continue
    exact.set(String(name).replace(/\s/g, ''), name)
    const aliases = String(c.alias || '').split(/[\s/,，、]+/).filter(Boolean)
    for (const a of aliases) {
      if (!alias.has(a)) alias.set(a, name)
    }
  }
  return { exact, alias }
}

function matchChampion(raw, index) {
  const s = cleanCell(raw).replace(/[\s·.'"]/g, '')
  if (!s) return { champion_name: null, champion_unknown: false }
  if (index.exact.has(s)) return { champion_name: index.exact.get(s), champion_unknown: false }
  if (index.alias.has(s)) return { champion_name: index.alias.get(s), champion_unknown: false }
  // 包含式匹配：如「暗裔剑魔」→ 剑魔
  for (const [a, name] of index.alias) {
    if (a.length >= 2 && s.includes(a)) return { champion_name: name, champion_unknown: false }
  }
  for (const [a, name] of index.exact) {
    if (a.length >= 2 && (s.includes(a) || a.includes(s))) return { champion_name: name, champion_unknown: false }
  }
  return { champion_name: cleanCell(raw), champion_unknown: true }
}

function fillYear(monthDay, now = new Date()) {
  if (!monthDay) return ''
  const s = String(monthDay).trim().replace(/\//g, '-')
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/)
  if (m) {
    const pad = (x) => String(x).padStart(2, '0')
    return `${m[1]}-${pad(m[2])}-${pad(m[3])} ${pad(m[4] || 0)}:${pad(m[5] || 0)}`
  }
  m = s.match(/^(?:(\d{1,2})[-月])?(\d{1,2})[-日]?\s*(\d{1,2}):(\d{2})/)
  if (m) {
    const pad = (x) => String(x).padStart(2, '0')
    const month = Number(m[1] || now.getMonth() + 1)
    const day = Number(m[2])
    return `${now.getFullYear()}-${pad(month)}-${pad(day)} ${pad(m[3])}:${pad(m[4])}`
  }
  return s
}

/**
 * 解析文字录入内容
 * @param {string} text AI 返回的文本
 * @param {Array} champions 英雄字典 [{champion_name, alias}]
 */
function parseText(text, champions = [], now = new Date()) {
  const warnings = []
  const rawLines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')

  const lines = []
  for (const line of rawLines) {
    const t = line.trim()
    if (!t) {
      lines.push('')
      continue
    }
    if (/^```/.test(t)) continue
    if (/^#{1,6}\s*/.test(t)) {
      lines.push('§' + t.replace(/^#{1,6}\s*/, ''))
      continue
    }
    lines.push(t)
  }

  const meta = { match_time: '', duration: null, red_kills: null, blue_kills: null }
  let header = null
  let currentTeam = null
  const players = []

  const champIndex = buildChampionIndex(champions)

  for (const line of lines) {
    if (!line) continue

    // 标题行（如「### 败方」）用来补阵营
    if (line.startsWith('§')) {
      const t = toTeam(line.slice(1), null)
      if (t) currentTeam = t
      continue
    }

    const kv = line.match(/^([^:：]{1,12})[:：]\s*(.*)$/)
    const cells = splitRow(line)
    const isTable = cells.length >= 3

    // 键值行（不是表格行时）
    if (kv && !isTable) {
      const label = cleanCell(kv[1]).replace(/\s|[*`]/g, '')
      const value = cleanCell(kv[2])
      const hit = META_KEYS.find((k) => k.re.test(label))
      if (hit) {
        if (hit.key === 'match_time') meta.match_time = value
        else if (hit.key === 'duration') meta.duration = toNumber(value)
        else if (hit.key === 'red_kills') meta.red_kills = toNumber(value)
        continue
      }
      if (/(胜方击杀|胜方总击杀|蓝方击杀)/.test(label)) {
        meta.blue_kills = toNumber(value)
        continue
      }
      if (/(时长)/.test(label) && meta.duration == null) {
        meta.duration = toNumber(value)
        continue
      }
    }

    // 表格表头
    if (!header && isTable) {
      const mapped = mapHeader(cells)
      const keys = mapped.map((m) => m.key)
      if (keys.includes('name') && (keys.includes('kills') || keys.includes('kda') || keys.includes('gold'))) {
        header = mapped
        continue
      }
      if (looksLikeSeparator(cells)) continue
      // 「败方 | xxx | ...」这种没有表头的数据行：忽略，等表头出现
      continue
    }

    if (!header) continue
    if (looksLikeSeparator(cells)) continue
    if (cells.every((c) => !c)) continue

    // 行内可能带「阵营」前缀，也可能完全按表头对齐
    const rec = {
      team: null,
      is_win: 0,
      name: '',
      tag: '',
      name_text: '',
      is_mvp: 0,
      kills: null,
      deaths: null,
      assists: null,
      gold: null,
      damage: null,
      damage_taken: null,
      participation: null,
      ward: null,
      score: null,
      champion_name: null,
      champion_unknown: false,
      position: null
    }
    let nameCell = ''

    for (const col of header) {
      const raw = cells[col.index]
      if (raw == null) continue
      const v = cleanCell(raw)
      if (!v) continue
      switch (col.key) {
        case 'team':
          rec.team = toTeam(v, rec.team)
          break
        case 'name':
          nameCell = v
          break
        case 'champion': {
          const m = matchChampion(v, champIndex)
          rec.champion_name = m.champion_name
          rec.champion_unknown = m.champion_unknown
          break
        }
        case 'position':
          rec.position = toPosition(v)
          break
        case 'kills':
          rec.kills = toNumber(v)
          break
        case 'deaths':
          rec.deaths = toNumber(v)
          break
        case 'assists':
          rec.assists = toNumber(v)
          break
        case 'kda': {
          const k = toKDA(v)
          if (k) {
            rec.kills = k.kills
            rec.deaths = k.deaths
            rec.assists = k.assists
          }
          break
        }
        case 'gold':
          rec.gold = toNumber(v)
          break
        case 'damage':
          rec.damage = toNumber(v)
          break
        case 'damage_taken':
          rec.damage_taken = toNumber(v)
          break
        case 'participation':
          rec.participation = toPercent(v)
          break
        case 'ward':
          rec.ward = toNumber(v)
          break
        case 'score':
          rec.score = toScore(v)
          break
        case 'mvp':
          rec.is_mvp = toMvp(v)
          break
        default:
          break
      }
    }

    // 名字列可能没被表头识别到（例如表头写「召唤师名称」漏了），退化为「含 # 的单元格」
    if (!nameCell) {
      const cand = cells.find((c) => /#/.test(c))
      if (cand) nameCell = cleanCell(cand)
    }
    if (!nameCell) continue

    const mm = nameCell.match(/^(.+?)\s*[#＃]\s*([0-9A-Za-z]+)$/)
    if (mm) {
      // 兼容 AI 仍带 #尾号 的写法：名字显示用去掉尾号，尾号留存仅作历史关联
      rec.name = mm[1].trim()
      rec.tag = mm[2].trim()
    } else {
      rec.name = nameCell
      rec.tag = ''
    }
    rec.name_text = nameCell

    if (rec.team == null) rec.team = currentTeam
    if (rec.team == null) {
      rec.team = players.filter((p) => p.team === 'red').length < 5 && players.length < 5 ? 'red' : 'blue'
      warnings.push(`选手「${rec.name_text}」未标注阵营，已按出现顺序推断，请核对`)
    }
    rec.is_win = rec.team === 'blue' ? 1 : 0

    const missing = []
    ;['kills', 'deaths', 'assists', 'gold', 'damage', 'score'].forEach((k) => {
      if (rec[k] == null) missing.push(k)
    })
    ;['damage_taken', 'participation', 'ward'].forEach((k) => {
      if (rec[k] == null) missing.push(k)
    })
    if (!rec.champion_name) missing.push('champion_name')
    if (!rec.position) missing.push('position')
    rec.missing = missing

    players.push(rec)
    currentTeam = rec.team
  }

  if (!players.length) {
    return {
      ok: false,
      error: '没有解析到选手数据，请确认文本中包含表头（阵营 | 选手 | 英雄 | 位置 | 击杀…）以及 10 行数据',
      players: [],
      warnings: []
    }
  }

  const redKills = players.filter((p) => p.team === 'red').reduce((s, p) => s + (p.kills || 0), 0)
  const blueKills = players.filter((p) => p.team === 'blue').reduce((s, p) => s + (p.kills || 0), 0)

  if (players.length !== 10) warnings.push(`解析到 ${players.length} 名选手（正常应为 10 名），请检查是否缺行或多行`)
  const redCount = players.filter((p) => p.team === 'red').length
  const blueCount = players.filter((p) => p.team === 'blue').length
  if (redCount !== 5 || blueCount !== 5) warnings.push(`阵营人数不均（败方 ${redCount} / 胜方 ${blueCount}），请核对阵营标注`)

  if (meta.red_kills != null && redKills !== meta.red_kills) {
    warnings.push(`败方选手击杀合计（${redKills}）与填写的败方击杀（${meta.red_kills}）不一致`)
  }
  if (meta.blue_kills != null && blueKills !== meta.blue_kills) {
    warnings.push(`胜方选手击杀合计（${blueKills}）与填写的胜方击杀（${meta.blue_kills}）不一致`)
  }

  const unknownChamps = players.filter((p) => p.champion_unknown).map((p) => p.champion_name)
  if (unknownChamps.length) {
    warnings.push(`以下英雄名不在内置字典中，请在表格里手动选择：${unknownChamps.join('、')}`)
  }

  return {
    ok: true,
    source: 'text',
    match_time: fillYear(meta.match_time, now),
    duration: meta.duration,
    team_red_kills: meta.red_kills != null ? meta.red_kills : redKills,
    team_blue_kills: meta.blue_kills != null ? meta.blue_kills : blueKills,
    players,
    warnings,
    baseInfo: null,
    advancedInfo: null
  }
}

module.exports = { parseText, toNumber, toPercent, toPosition, toKDA, splitRow, mapHeader }
