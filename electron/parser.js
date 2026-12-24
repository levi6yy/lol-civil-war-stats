// 截图 OCR 文字块 → 结构化对局数据
// 设计要点：
// 1) 以表头文字（KDA/金钱/英雄伤害/评价/参团率/插眼/承受伤害）的 x 坐标为锚点，
//    按 x 距离把每个数值块分配到对应列，避免依赖固定列序（两张图列可能不同）；
// 2) 用「败方/胜方」标题行的 y 坐标划分阵营；
// 3) 同一阵营内按 y 聚类得到选手行；
// 4) MVP/SVP 徽标单独识别，挂到最近选手行。

const COLUMN_ALIASES = [
  { key: 'kda', words: ['KDA', 'KDA值'], type: 'kda' },
  { key: 'gold', words: ['金钱', '金币'], type: 'number' },
  { key: 'damage', words: ['英雄伤害', '伤害'], type: 'number' },
  { key: 'score', words: ['评价', '评分'], type: 'score' },
  { key: 'participation', words: ['参团率'], type: 'percent' },
  { key: 'ward', words: ['插眼', '插眼数'], type: 'int' },
  { key: 'damage_taken', words: ['承受伤害', '承伤'], type: 'number' }
]

const NUMERIC_KEYS = ['kda', 'gold', 'damage', 'score', 'participation', 'ward', 'damage_taken']

function normText(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/[，,]/g, '')
    .replace(/[：:]/g, '')
    .toUpperCase()
}

// 编辑距离（用于徽标与英雄名模糊判断）
function editDistance(a, b) {
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[n]
}

// 文本相似度 0~1
function similarity(a, b) {
  a = normText(a)
  b = normText(b)
  if (!a || !b) return 0
  if (a === b) return 1
  const d = editDistance(a, b)
  return 1 - d / Math.max(a.length, b.length)
}

function clusterRows(blocks, tolerance) {
  const sorted = [...blocks].sort((x, y) => x.y - y.y)
  const rows = []
  for (const b of sorted) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(b.y - last.y) <= tolerance) {
      last.blocks.push(b)
      // 行中心按块高度加权更新
      const total = last.blocks.reduce((s, it) => s + it.y, 0)
      last.y = total / last.blocks.length
      last.top = Math.min(last.top, b.top)
      last.bottom = Math.max(last.bottom, b.bottom)
    } else {
      rows.push({ y: b.y, top: b.top, bottom: b.bottom, blocks: [b] })
    }
  }
  rows.forEach((r) => r.blocks.sort((a, b) => a.left - b.left))
  return rows
}

// 数值文本解析
function parseKDA(text) {
  const m = String(text).match(/(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)/)
  if (!m) return null
  return { kills: +m[1], deaths: +m[2], assists: +m[3] }
}

function parseNumber(text) {
  const raw = String(text).replace(/\s+/g, '')
  const m = raw.match(/^([\d.,]+)\s*([kK万wW]?)\s*%?$/)
  if (!m) {
    // 兼容 OCR 把 k 识别成 K 或丢失小数
    const m2 = raw.match(/([\d.,]+)([kK万wW])/)
    if (!m2) return null
    const num = parseFloat(m2[1].replace(/,/g, ''))
    if (Number.isNaN(num)) return null
    const unit = m2[2].toLowerCase()
    if (unit === 'k') return Math.round(num * 1000)
    if (unit === '万' || unit === 'w') return Math.round(num * 10000)
    return Math.round(num)
  }
  const num = parseFloat(m[1].replace(/,/g, ''))
  if (Number.isNaN(num)) return null
  const unit = (m[2] || '').toLowerCase()
  if (unit === 'k') return Math.round(num * 1000)
  if (unit === '万' || unit === 'w') return Math.round(num * 10000)
  return Math.round(num)
}

function parsePercent(text) {
  const m = String(text).replace(/\s+/g, '').match(/([\d.]+)\s*%/)
  if (!m) return null
  const v = parseFloat(m[1])
  return Number.isNaN(v) ? null : v
}

function parseScore(text) {
  const m = String(text).replace(/\s+/g, '').match(/^(\d+(?:\.\d+)?)$/)
  if (!m) return null
  return parseFloat(m[1])
}

const BADGE_RE = /^[A-Z]{2,4}$/
function isBadgeBlock(b) {
  const t = normText(b.text)
  if (!BADGE_RE.test(t)) return false
  // 与 MVP / SVP 的编辑距离不超过 2 视为徽标（OCR 常见 MUP/GUP/MPV）
  return editDistance(t, 'MVP') <= 2 || editDistance(t, 'SVP') <= 2
}

// 头像/MVP徽标所在的左侧装饰区
function isLeftZone(b, imgW) {
  return b.right < imgW * 0.115
}

// 识别表头行：包含了已知列名
function detectHeaderColumns(row) {
  const cols = []
  for (const b of row.blocks) {
    const t = normText(b.text)
    let matched = null
    for (const def of COLUMN_ALIASES) {
      if (def.words.some((w) => t === normText(w) || t.replace(/[!！]/g, '') === normText(w))) {
        matched = def
        break
      }
    }
    if (matched) cols.push({ key: matched.key, type: matched.type, x: b.x, text: b.text })
  }
  return cols
}

function headerKeySet(cols) {
  return cols.map((c) => c.key).sort().join('|')
}

/**
 * 表头没被 OCR 认出来时，用数据列本身反推缺失的列。
 * 常见情况：「评价」表头是灰色小字，深色底上经常整块漏识别，
 * 但下面的 12.0 / 10.3 这些数值都读到了，导致整列丢失、双图对齐也失败。
 */
function inferColumns(sec, imgW) {
  const numericCols = sec.headerCols.filter((c) => NUMERIC_KEYS.includes(c.key))
  if (!sec.rows.length) return
  const firstColX = numericCols.length ? Math.min(...numericCols.map((c) => c.x)) : imgW * 0.62
  // 只统计真正有选手名的行，避免把装饰行算进分母
  const bodyRows = sec.rows.filter((r) =>
    r.blocks.some((b) => b.x < firstColX - 30 && b.right < firstColX - 10 && !isLeftZone(b, imgW))
  )
  const rowsForInfer = bodyRows.length ? bodyRows : sec.rows
  if (!rowsForInfer.length) return

  const orphans = []
  for (const r of rowsForInfer) {
    for (const b of r.blocks) {
      if (b.x < firstColX - 30) continue
      if (parseNumber(b.text) == null && parsePercent(b.text) == null) continue
      // 列名本身不算数据
      if (COLUMN_ALIASES.some((d) => d.words.some((w) => normText(b.text) === normText(w)))) continue
      let minD = Infinity
      for (const c of numericCols) minD = Math.min(minD, Math.abs(b.x - c.x))
      if (minD <= 45) continue
      orphans.push({ x: b.x, y: r.y, text: b.text })
    }
  }
  if (!orphans.length) return

  orphans.sort((a, b) => a.x - b.x)
  const clusters = []
  for (const o of orphans) {
    const last = clusters[clusters.length - 1]
    if (last && Math.abs(o.x - last.x) <= 25) {
      if (!last.ys.has(Math.round(o.y / 8))) {
        last.ys.add(Math.round(o.y / 8))
        last.items.push(o)
        last.x = last.items.reduce((s, it) => s + it.x, 0) / last.items.length
      }
    } else {
      clusters.push({ x: o.x, items: [o], ys: new Set([Math.round(o.y / 8)]) })
    }
  }

  const needMin = Math.max(2, Math.ceil(rowsForInfer.length * 0.5))
  for (const cl of clusters) {
    if (cl.items.length < needMin) continue
    const texts = cl.items.map((it) => it.text)
    const nums = texts.map((t) => parseNumber(t))
    const isScore = texts.filter((t) => /^\d{1,2}(?:\.\d+)?$/.test(String(t).replace(/\s+/g, '')) && parseFloat(t) <= 20).length / texts.length >= 0.7
    const isPct = texts.filter((t) => parsePercent(t) != null).length / texts.length >= 0.7
    const isBig = nums.filter((n) => n != null && n >= 3000).length / texts.length >= 0.7
    const isSmallInt = nums.filter((n) => n != null && Number.isInteger(n) && n >= 0 && n <= 100).length / texts.length >= 0.7
    const taken = (k) => sec.headerCols.some((c) => c.key === k)
    let def = null
    if (!taken('score') && isScore) def = { key: 'score', type: 'score' }
    else if (!taken('participation') && isPct) def = { key: 'participation', type: 'percent' }
    else if (!taken('damage_taken') && isBig) def = { key: 'damage_taken', type: 'number' }
    else if (!taken('ward') && isSmallInt) def = { key: 'ward', type: 'int' }
    if (!def) continue
    sec.headerCols.push({ key: def.key, type: def.type, x: cl.x, text: `(inferred ${def.key})`, inferred: true })
  }
}

/**
 * 解析单张截图为「按阵营分段的选手行」
 */
function parseScreenshot(ocrResult) {
  const blocks = (ocrResult.blocks || []).filter((b) => b.text && b.text.trim())
  const imgH = ocrResult.height || 1000
  const imgW = ocrResult.width || 1000
  const heights = blocks.map((b) => b.height_px).filter((h) => h > 6 && h < 40)
  heights.sort((a, b) => a - b)
  const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 14
  const rowTol = Math.max(8, Math.min(16, medianH * 0.7))

  // 徽标（MVP/SVP）与左侧小字单独拿出来
  const badges = blocks.filter((b) => isBadgeBlock(b) && isLeftZone(b, imgW))

  // 顶部公共信息区：时间/比赛时长/击杀
  const headerZone = blocks.filter((b) => b.y < imgH * 0.14)
  const meta = { match_time: null, duration: null, kills: null }
  for (const b of headerZone) {
    const t = b.text.replace(/\s+/g, '')
    const dt = t.match(/(\d{1,2})-(\d{1,2})\s*(\d{1,2}):(\d{2})/)
    if (dt && !meta.match_time) {
      meta.match_time = { month: +dt[1], day: +dt[2], hour: +dt[3], minute: +dt[4] }
    }
    const dur = t.match(/(\d{1,3})\s*(?:分钟|分|min)/)
    if (dur && b.x > imgW * 0.2 && b.x < imgW * 0.45 && !meta.duration) meta.duration = +dur[1]
    const k = t.match(/^(\d{1,3})\/(\d{1,3})$/)
    if (k && b.x > imgW * 0.4 && b.x < imgW * 0.6 && !meta.kills) meta.kills = { a: +k[1], b: +k[2] }
  }

  // 所有行参与聚类（左侧“败方/胜方”标题本身也在左侧装饰区，不能丢掉）
  const rows = clusterRows(blocks, rowTol)

  // 阵营标题行
  const sectionRows = []
  for (const r of rows) {
    const joined = r.blocks.map((b) => b.text).join('')
    if (/败方/.test(joined)) sectionRows.push({ y: r.y, team: 'red', row: r })
    else if (/胜方/.test(joined)) sectionRows.push({ y: r.y, team: 'blue', row: r })
  }

  const sections = []
  for (let i = 0; i < sectionRows.length; i++) {
    const cur = sectionRows[i]
    const next = sectionRows[i + 1]
    const yStart = cur.y
    const yEnd = next ? next.y : imgH
    const headerCols = detectHeaderColumns(cur.row)
    const bodyRows = rows.filter((r) => r.y > yStart + rowTol && r.y < yEnd - rowTol * 0.5)
    sections.push({
      team: cur.team,
      y: cur.y,
      headerCols,
      headerSignature: headerKeySet(headerCols),
      rows: bodyRows,
      // 阵营行里的「本队击杀/本队死亡/本队助攻」，例如胜方 30/16/45、败方 16/30/45
      totals: parseSectionTotals(cur.row),
      // 阵营标题行里的总击杀/总经济等杂项，仅做参考
      rawHeader: cur.row.blocks.map((b) => b.text).join(' ')
    })
  }

  // 表头漏识别时，从数据列反推（必须在解析选手行之前）
  for (const sec of sections) {
    inferColumns(sec, imgW)
    sec.headerSignature = headerKeySet(sec.headerCols)
  }

  // 每个阵营解析选手行
  const players = []
  const MAX_TEAM_PLAYERS = 5
  const dataFieldCount = (p) =>
    ['kills', 'deaths', 'assists', 'gold', 'damage', 'damage_taken', 'participation', 'ward', 'score'].filter(
      (k) => p[k] != null
    ).length
  for (const sec of sections) {
    const cols = sec.headerCols
    const numericCols = cols.filter((c) => NUMERIC_KEYS.includes(c.key))
    const firstColX = numericCols.length ? Math.min(...numericCols.map((c) => c.x)) : imgW * 0.62
    const candidates = []
    for (const r of sec.rows) {
      // 选手名字块：位于数值列左侧、且较长
      const nameBlocks = r.blocks.filter(
        (b) => b.x < firstColX - 30 && b.right < firstColX - 10 && !isLeftZone(b, imgW)
      )
      if (!nameBlocks.length) continue
      const nameText = nameBlocks
        .map((b) => b.text)
        .join('')
        .trim()
      // 过滤掉头像区误识别、纯数字/图标
      if (!/[#＃]/.test(nameText) && nameText.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').length < 2) continue
      if (/^(BAN|GUP|MUP|MVP|SVP)$/i.test(nameText)) continue
      // 名字下方的成就小图标（如「羊神」标签）会被单独聚成一行，按噪声丢掉：
      // 只有 1~2 个块、没有数字/字母/#、字很短、置信度不高
      if (
        r.blocks.length <= 2 &&
        !/[#＃0-9A-Za-z]/.test(nameText) &&
        nameText.replace(/\s+/g, '').length <= 4 &&
        Math.max(...r.blocks.map((b) => b.score || 0)) < 0.8
      ) {
        continue
      }

      const cell = { raw: {} }
      for (const b of r.blocks) {
        if (b.x < firstColX - 30) continue
        // 找最近的列
        let best = null
        for (const c of numericCols) {
          const d = Math.abs(b.x - c.x)
          if (!best || d < best.d) best = { c, d }
        }
        if (!best || best.d > 60) continue
        cell.raw[best.c.key] = b.text
      }

      const kda = cell.raw.kda ? parseKDA(cell.raw.kda) : null
      const rec = {
        team: sec.team,
        is_win: sec.team === 'blue' ? 1 : 0,
        order: 0,
        name_text: nameText,
        raw: cell.raw,
        kills: kda ? kda.kills : null,
        deaths: kda ? kda.deaths : null,
        assists: kda ? kda.assists : null,
        gold: cell.raw.gold ? parseNumber(cell.raw.gold) : null,
        damage: cell.raw.damage ? parseNumber(cell.raw.damage) : null,
        damage_taken: cell.raw.damage_taken ? parseNumber(cell.raw.damage_taken) : null,
        participation: cell.raw.participation ? parsePercent(cell.raw.participation) : null,
        ward: cell.raw.ward != null ? parseNumber(cell.raw.ward) : null,
        score: cell.raw.score ? parseScore(cell.raw.score) : null,
        rowY: r.y
      }
      candidates.push(rec)
    }

    // 名字下方的成就标签（例如头像旁「4 神」被 OCR 成 x4神）偶尔会独自聚成一行。
    // 它紧贴上一名选手、没有 #尾号、也没有任何数值列，按「子行」过滤掉。
    const gaps = []
    for (let i = 1; i < candidates.length; i++) {
      const d = candidates[i].rowY - candidates[i - 1].rowY
      if (d > 0) gaps.push(d)
    }
    gaps.sort((a, b) => a - b)
    const step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0
    const filtered = []
    for (const p of candidates) {
      const prevY = filtered.length ? filtered[filtered.length - 1].rowY : null
      const textLen = p.name_text.replace(/\s+/g, '').length
      const isSubRow =
        step > 0 &&
        prevY != null &&
        p.rowY - prevY < step * 0.6 &&
        !/[#＃]/.test(p.name_text) &&
        textLen <= 6 &&
        dataFieldCount(p) === 0
      if (isSubRow) continue
      filtered.push(p)
    }

    // 英雄联盟每队只有 5 人：解析结果超出时只保留数据最完整的 5 行（防止噪声行挤掉真人）
    let kept = filtered
    if (kept.length > MAX_TEAM_PLAYERS) {
      kept = [...kept]
        .sort((a, b) => {
          const diff = dataFieldCount(b) - dataFieldCount(a)
          if (diff) return diff
          const tagDiff = (/[#＃]/.test(b.name_text) ? 1 : 0) - (/[#＃]/.test(a.name_text) ? 1 : 0)
          if (tagDiff) return tagDiff
          return a.rowY - b.rowY
        })
        .slice(0, MAX_TEAM_PLAYERS)
        .sort((a, b) => a.rowY - b.rowY)
    }
    kept.forEach((p, i) => {
      p.order = i
      players.push(p)
    })
  }

  // 姓名解析
  for (const p of players) {
    const t = p.name_text.replace(/\s+/g, '')
    const m = t.match(/^(.*?)[#＃]\s*(\d*)/)
    if (m) {
      p.name = m[1].replace(/[.．…]+$/, '').trim()
      p.tag = m[2] || ''
      p.truncated = /[.．…]{2,}$/.test(t) || /\.\./.test(t)
    } else {
      p.name = t
      p.tag = ''
      p.truncated = false
    }
  }

  // 徽标挂到最近的行（同一阵营内）
  for (const p of players) {
    const b = badges.find((bg) => Math.abs(bg.y - p.rowY) < medianH * 1.6)
    if (b) p.has_badge = true
  }
  for (const sec of sections) {
    const secPlayers = players.filter((p) => p.team === sec.team)
    if (!secPlayers.length) continue
    // 若只有一枚徽标，则为该队 MVP
    const badged = secPlayers.filter((p) => p.has_badge)
    if (badged.length === 1) badged[0].is_mvp = 1
    else if (!badged.length) {
      // 兜底：评价分最高者
      const sorted = [...secPlayers].sort((a, b) => (b.score || 0) - (a.score || 0))
      if (sorted[0] && sorted[0].score != null) sorted[0].is_mvp = 1
    } else {
      badged.sort((a, b) => (b.score || 0) - (a.score || 0))
      badged[0].is_mvp = 1
    }
  }

  const detectedFields = new Set()
  sections.forEach((s) => s.headerCols.forEach((c) => detectedFields.add(c.key)))

  return {
    meta,
    sections: sections.map((s) => ({
      team: s.team,
      headerCols: s.headerCols,
      signature: s.headerSignature,
      playerCount: players.filter((p) => p.team === s.team).length,
      rawHeader: s.rawHeader,
      // 阵营行里的「本队击杀/本队死亡/本队助攻」，例如胜方 30/16/45、败方 16/30/45
      totals: s.totals || null
    })),
    players: players.map((p) => ({ ...p, is_mvp: p.is_mvp || 0 })),
    hasAdvanced: detectedFields.has('participation') || detectedFields.has('damage_taken'),
    hasBase: detectedFields.has('damage') || detectedFields.has('kda')
  }
}

// 从阵营行里抽出「本队击杀/本队死亡/本队助攻」。
// 只在单个文本块里匹配，不能用整行拼串——否则「55」和后面的「68.58k」会粘成 556。
function parseSectionTotals(row) {
  for (const b of (row && row.blocks) || []) {
    const t = String(b.text || '').replace(/\s+/g, '')
    // 允许前面粘连「胜方/败方」或货币符号，但数字边界要卡死，避免把 55 和 68.58k 粘成 5568
    const m = t.match(/(?:^|[^\d.])(\d{1,3})\/(\d{1,3})\/(\d{1,3})(?![\d.])/)
    if (m) return { kills: +m[1], deaths: +m[2], assists: +m[3] }
  }
  return null
}

/** 根据当前日期补全年份 */
function fillYear(mt, now = new Date()) {
  if (!mt) return null
  let year = now.getFullYear()
  const candidate = new Date(year, mt.month - 1, mt.day, mt.hour, mt.minute)
  if (candidate.getTime() - now.getTime() > 31 * 24 * 3600 * 1000) year -= 1
  const pad = (n) => String(n).padStart(2, '0')
  return `${year}-${pad(mt.month)}-${pad(mt.day)} ${pad(mt.hour)}:${pad(mt.minute)}`
}

/**
 * 双图合并：以行为主（同局两张图行序一致），并用「评价分 + 尾部编号」校验
 */
function mergeParsed(base, advanced, now = new Date()) {
  // 只上传一张截图时 advanced 为 null，这里兜底成空对象，避免读 meta 报错
  base = base || {}
  advanced = advanced || {}
  const warnings = []
  const basePlayers = (base && base.players) || []
  const advPlayers = (advanced && advanced.players) || []

  const teams = ['red', 'blue']
  const merged = []
  let alignInfo = 'row'

  const tagOf = (p) => (p.tag ? p.tag.slice(-2) : '')

  for (const team of teams) {
    const bList = basePlayers.filter((p) => p.team === team)
    const aList = advPlayers.filter((p) => p.team === team)
    if (bList.length !== aList.length) {
      warnings.push(`${team === 'red' ? '败方' : '胜方'}两张截图的选手行数不一致（${bList.length} vs ${aList.length}），请人工核对`)
    }
    const used = new Set()
    bList.forEach((bp, idx) => {
      let match = null
      let matchIdx = -1
      // 1) 同行号 + 评价分一致
      const same = aList[idx]
      if (same && !used.has(idx) && bp.score != null && same.score != null && Math.abs(bp.score - same.score) < 0.05) {
        match = same
        matchIdx = idx
      }
      if (!match) {
        // 2) 在未使用行里找 评价分一致 且 尾号相近
        let best = null
        aList.forEach((ap, i) => {
          if (used.has(i)) return
          let s = 0
          if (bp.score != null && ap.score != null && Math.abs(bp.score - ap.score) < 0.05) s += 3
          if (tagOf(bp) && tagOf(bp) === tagOf(ap)) s += 2
          if (!best || s > best.s) best = { p: ap, i, s }
        })
        if (best && best.s >= 3) {
          match = best.p
          matchIdx = best.i
          alignInfo = 'fuzzy'
        }
      }
      // 3) 两张图都缺「评价」时上面的对齐方式全都失效，按行号兜底（同局两张图行序一致）
      if (!match && same && !used.has(idx) && aList.length === bList.length) {
        match = same
        matchIdx = idx
        alignInfo = 'index'
      }
      if (match) used.add(matchIdx)
      if (match && alignInfo === 'fuzzy') {
        warnings.push(`选手 ${bp.name_text} 的对应关系为模糊匹配，请确认`)
      }

      const ap = match || {}
      const field = (k) => (bp[k] != null ? bp[k] : ap[k] != null ? ap[k] : null)
      // kda/gold/damage/score 以基础图为准，缺失时用高阶图补
      const rec = {
        team,
        is_win: bp.is_win,
        name: bp.name || ap.name || '',
        tag: bp.tag || ap.tag || '',
        name_text: bp.name_text || ap.name_text || '',
        truncated: !!(bp.truncated || ap.truncated),
        is_mvp: bp.is_mvp || ap.is_mvp || 0,
        kills: field('kills'),
        deaths: field('deaths'),
        assists: field('assists'),
        gold: field('gold'),
        damage: field('damage'),
        damage_taken: field('damage_taken'),
        participation: field('participation'),
        ward: field('ward'),
        score: field('score'),
        raw: { base: bp.raw, advanced: ap.raw },
        rowY: bp.rowY
      }
      const missing = []
      ;['kills', 'deaths', 'assists', 'gold', 'damage', 'score'].forEach((k) => {
        if (rec[k] == null) missing.push(k)
      })
      ;['damage_taken', 'participation', 'ward'].forEach((k) => {
        if (rec[k] == null) missing.push(k)
      })
      rec.missing = missing
      merged.push(rec)
    })
  }

  // 缺失的高阶字段给出汇总提示
  const missingAdv = merged.filter((p) => p.damage_taken == null || p.participation == null).length
  if (missingAdv) {
    warnings.push(`有 ${missingAdv} 名选手未能识别到参团率/插眼/承受伤害，可在编辑页手动补录（不补录时相关指标自动跳过）`)
  }

  // 阵营信息
  const metaSource = {
    match_time: (base.meta && base.meta.match_time) || (advanced.meta && advanced.meta.match_time),
    duration: (base.meta && base.meta.duration) || (advanced.meta && advanced.meta.duration),
    kills: (base.meta && base.meta.kills) || (advanced.meta && advanced.meta.kills)
  }

  // 两张图公共信息一致性校验
  if (base.meta && advanced.meta) {
    if (base.meta.duration && advanced.meta.duration && base.meta.duration !== advanced.meta.duration) {
      warnings.push(`两张截图的比赛时长不一致（${base.meta.duration} 分钟 / ${advanced.meta.duration} 分钟），可能不是同一局`)
    }
    if (
      base.meta.match_time &&
      advanced.meta.match_time &&
      (base.meta.match_time.month !== advanced.meta.match_time.month ||
        base.meta.match_time.day !== advanced.meta.match_time.day)
    ) {
      warnings.push('两张截图的对局日期不一致，请确认是否为同一局')
    }
  }

  const redKills = merged.filter((p) => p.team === 'red').reduce((s, p) => s + (p.kills || 0), 0)
  const blueKills = merged.filter((p) => p.team === 'blue').reduce((s, p) => s + (p.kills || 0), 0)

  // 阵营行自带「本队击杀/死亡/助攻」，两队都有就直接用它当基准，不受上下排布影响
  const sectionTotals = {}
  for (const src of [base, advanced]) {
    for (const s of (src && src.sections) || []) {
      if (s.totals && !sectionTotals[s.team]) sectionTotals[s.team] = s.totals
    }
  }
  // 截图里哪支队伍排在前面（顶部「击杀 A/B」的左右顺序跟着它走）
  const firstTeam =
    (base.sections && base.sections[0] && base.sections[0].team) ||
    (advanced.sections && advanced.sections[0] && advanced.sections[0].team) ||
    'red'

  let expect = null
  let expectFrom = ''
  if (sectionTotals.red && sectionTotals.blue) {
    expect = { red: sectionTotals.red.kills, blue: sectionTotals.blue.kills }
    expectFrom = '阵营行总击杀'
  } else if (metaSource.kills) {
    const a = metaSource.kills.a
    const b = metaSource.kills.b
    expect = firstTeam === 'blue' ? { blue: a, red: b } : { red: a, blue: b }
    expectFrom = `顶部击杀（${firstTeam === 'blue' ? '胜方' : '败方'}在前）`
  }

  if (expect) {
    // 只在不同队合计都不相等时才报，避免单边识别误差误报
    const okRed = expect.red == null || redKills === expect.red
    const okBlue = expect.blue == null || blueKills === expect.blue
    if (!okRed || !okBlue) {
      const detail = []
      if (!okRed) detail.push(`败方 ${redKills}≠${expect.red}`)
      if (!okBlue) detail.push(`胜方 ${blueKills}≠${expect.blue}`)
      warnings.push(
        `选手击杀合计（败方 ${redKills} / 胜方 ${blueKills}）与${expectFrom}（败方 ${expect.red} / 胜方 ${expect.blue}）不一致：${detail.join('，')}，可能有识别错误`
      )
    }
    // 顶部比分和阵营行都对得上时才提示顺序问题，纯粹是给人参考
    if (sectionTotals.red && sectionTotals.blue && metaSource.kills) {
      const mapped = firstTeam === 'blue' ? { blue: metaSource.kills.a, red: metaSource.kills.b } : { red: metaSource.kills.a, blue: metaSource.kills.b }
      if (mapped.red !== sectionTotals.red.kills || mapped.blue !== sectionTotals.blue.kills) {
        warnings.push(
          `顶部击杀（${metaSource.kills.a}/${metaSource.kills.b}）与阵营行总击杀（败方 ${sectionTotals.red.kills} / 胜方 ${sectionTotals.blue.kills}）对不上，以阵营行为准`
        )
      }
    }
  }

  return {
    match_time: fillYear(metaSource.match_time, now),
    duration: metaSource.duration,
    team_red_kills: redKills,
    team_blue_kills: blueKills,
    players: merged,
    warnings,
    align: alignInfo,
    baseInfo: { sections: base.sections, players: basePlayers },
    advancedInfo: { sections: advanced.sections, players: advPlayers }
  }
}

/**
 * 收集主识别漏掉的数值单元格（供 Python 定点补识别）
 * 返回 [{ id, path, x, y, w, h, team, order, key, type }]
 */
function collectMissingCells(parsed, imgPath, imgW) {
  const targets = []
  const cols = []
  for (const sec of parsed.sections || []) {
    for (const c of sec.headerCols || []) {
      if (!NUMERIC_KEYS.includes(c.key)) continue
      if (!cols.find((x) => x.key === c.key && x.team === sec.team)) cols.push({ ...c, team: sec.team })
    }
  }
  for (const p of parsed.players || []) {
    for (const c of cols.filter((x) => x.team === p.team)) {
      const raw = p.raw[c.key]
      let ok = raw != null && String(raw).trim() !== ''
      if (ok) {
        if (c.key === 'kda') ok = !!parseKDA(raw)
        else if (c.type === 'percent') ok = parsePercent(raw) != null
        else if (c.type === 'score') ok = parseScore(raw) != null
        else ok = parseNumber(raw) != null
      }
      if (!ok) {
        targets.push({
          id: `${p.team}:${p.order}:${c.key}`,
          path: imgPath,
          x: Math.round(c.x),
          y: Math.round(p.rowY),
          w: 60,
          h: 28,
          team: p.team,
          order: p.order,
          key: c.key,
          type: c.type
        })
      }
    }
  }
  return targets
}

/** 把补识别结果写回解析对象 */
function applyCellResults(parsed, cells) {
  const byId = {}
  for (const p of parsed.players || []) {
    byId[`${p.team}:${p.order}`] = p
  }
  const numCols = {}
  for (const sec of parsed.sections || []) {
    for (const c of sec.headerCols || []) numCols[`${sec.team}:${c.key}`] = c
  }
  let filled = 0
  for (const cell of cells || []) {
    if (!cell.text) continue
    const [team, orderStr, key] = String(cell.id).split(':')
    // 插眼只可能是 0~99 的整数，OCR 常带出全角数字/货币符号，先把非数字剔掉
    let raw = String(cell.text)
    if (key === 'ward') {
      const digits = raw.replace(/[^\d]/g, '')
      if (!digits || digits.length > 2) continue
      raw = digits
    }
    // 小字号单数字放大后置信度通常只有 0.3 左右，两种预处理结果一致时放宽到 0.25；
    // 插眼列是单个 1~2 位数字（0~60），公差更大，单独再放宽一档
    const agree = cell.agree === true
    const singleDigitWard = key === 'ward' && /^\d$/.test(raw)
    if (cell.score < 0.5 && !(agree && cell.score >= 0.25) && !(singleDigitWard && cell.score >= 0.15)) continue
    const p = byId[`${team}:${orderStr}`]
    const col = numCols[`${team}:${key}`]
    if (!p || !col) continue
    let valid = false
    if (key === 'kda') valid = !!parseKDA(raw)
    else if (col.type === 'percent') valid = parsePercent(raw) != null
    else if (col.type === 'score') valid = parseScore(raw) != null
    else valid = parseNumber(raw) != null
    if (!valid) continue
    p.raw[key] = raw
    if (key === 'kda') {
      const k = parseKDA(raw)
      p.kills = k.kills
      p.deaths = k.deaths
      p.assists = k.assists
    } else if (key === 'gold') p.gold = parseNumber(raw)
    else if (key === 'damage') p.damage = parseNumber(raw)
    else if (key === 'damage_taken') p.damage_taken = parseNumber(raw)
    else if (key === 'ward') p.ward = parseNumber(raw)
    else if (key === 'participation') p.participation = parsePercent(raw)
    else if (key === 'score') p.score = parseScore(raw)
    filled++
  }
  return filled
}

module.exports = {
  parseScreenshot,
  mergeParsed,
  similarity,
  parseNumber,
  parseKDA,
  collectMissingCells,
  applyCellResults
}
