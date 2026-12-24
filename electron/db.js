// SQLite 本地数据库（sql.js，纯 JS 无原生编译依赖）
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const championData = require('./champions-data')
const {
  computeMatchMetrics,
  round,
  DEFAULT_TEMPLATES,
  setChampionClassResolver,
  gradeOf,
  buildCalibration,
  setCalibration,
  getCalibration,
  setWinMod,
  getWinMod,
  setModel,
  currentModel,
  currentModelId,
  listModels,
  setV4Calibration,
  getV4Calibration,
  buildV4Calibration,
  scoreV4Indicator,
  v4ThresholdsOf,
  V4_VERSION,
  V4_TARGET,
  V4_TARGET_SD,
  V4_K_MIN,
  V4_K_MAX,
  V4_METRIC_KEYS,
  V4_METRIC_LABELS,
  V4_DIM_ORDER,
  V4_DIM_LABELS,
  V4_DIM_METRICS
} = require('./metrics')
const championClasses = require('./champion-classes')
const { similarity } = require('./parser')

// 评分 2.0 的「英雄定位修正」需要知道英雄是坦克还是刺客
setChampionClassResolver(championClasses.classOf)
// 评分体系版本：与 settings.scoring_version 比对，旧版本库启动时自动重算
const SCORING_VERSION = 'v3j'
// 位置校准目标分：五位置均分统一拉到这个值（取旧版全库均分 7.37 附近，整体观感不变）
const CALIB_TARGET = 7.35
// 位置标准化的目标标准差：取和旧版（v2b 全体 σ≈1.62）接近的值，避免把分数压成一团
const CALIB_TARGET_SD = 1.6
// 位置标准化强度：1 = 完全对齐，0 = 不调整
const CALIB_STRENGTH = 1
// 位置系数的允许区间：只压缩不放大小（k≤1），避免单场高分被放大冲上榜首
const CALIB_K_MIN = 0.65
const CALIB_K_MAX = 1.0
// 阈值标定方法：affine（温和，保留文档档距）| quantile（激进，各档强制走分位）
const CALIB_METHOD = 'affine'
// 新阈值相对「文档线×0.85」的靠拢程度：1=完全用本库分布，越小越接近旧观感
const CALIB_SHRINK = 0.45
// 位置均分不强行拉平：保留旧版（2.x）位置差距的比例，只把 1.9 分的差距压到 0.6 分左右
const POS_KEEP = 0.3
const CALIB_POS_ANCHOR = { 上单: 7.67, 打野: 6.23, 中单: 7.81, ADC: 6.98, 辅助: 8.13 }
// 胜负系数幅度（胜 +x、负 −x），1.4.2 起默认 8%
const WIN_DELTA = 0.08
// 运行时生效值（可被 settings.scoring_tuning 覆盖）
let CURRENT_POS_KEEP = POS_KEEP

function clampNum(v, lo, hi) {
  const n = Number(v)
  if (!isFinite(n)) return lo
  return Math.min(Math.max(n, lo), hi)
}

let SQL = null
let db = null
let dbFile = null
// 当前生效的位置校准系数（settings.pos_calib.k），单局重算也要用它
let POS_K = null

// 展示用名字：去掉「#尾号」，库里的 player_id / tag 仍保留用于区分与关联
function displayOf(s) {
  const t = String(s == null ? '' : s).replace(/\s*[#＃].*$/, '').trim()
  return t
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS matches (
  match_id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_time TEXT,
  duration INTEGER,
  team_red_kills INTEGER,
  team_blue_kills INTEGER,
  screenshot_base_path TEXT,
  screenshot_advanced_path TEXT,
  season TEXT DEFAULT 'default',
  create_time TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  display_name TEXT,
  tag TEXT,
  create_time TEXT,
  last_seen TEXT,
  person_id INTEGER
);
CREATE TABLE IF NOT EXISTS persons (
  person_id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_name TEXT UNIQUE NOT NULL,
  note TEXT,
  create_time TEXT
);
CREATE TABLE IF NOT EXISTS champions (
  champion_id INTEGER PRIMARY KEY AUTOINCREMENT,
  champion_name TEXT UNIQUE,
  alias TEXT
);
CREATE TABLE IF NOT EXISTS match_details (
  detail_id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER,
  player_id TEXT,
  champion_name TEXT,
  position TEXT,
  is_win INTEGER,
  is_mvp INTEGER,
  kills INTEGER,
  deaths INTEGER,
  assists INTEGER,
  gold INTEGER,
  damage INTEGER,
  damage_taken INTEGER,
  team_participation REAL,
  ward_placed INTEGER,
  score REAL,
  damage_ratio REAL,
  tank_ratio REAL,
  damage_conversion REAL,
  tank_conversion REAL,
  kda_factor REAL,
  comprehensive_score REAL,
  match_rank INTEGER,
  score_detail TEXT,
  gold_ratio REAL,
  damage_per_min REAL,
  gold_per_min REAL,
  damage_tank_ratio REAL,
  economy_rate REAL,
  kill_participation REAL,
  death_cost REAL,
  ward_per_min REAL,
  vision_gold REAL,
  assist_ratio REAL,
  tags TEXT
);
CREATE TABLE IF NOT EXISTS seasons (
  season_id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  create_time TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX IF NOT EXISTS idx_details_player ON match_details(player_id);
CREATE INDEX IF NOT EXISTS idx_details_match ON match_details(match_id);
CREATE INDEX IF NOT EXISTS idx_details_champion ON match_details(champion_name);
CREATE INDEX IF NOT EXISTS idx_matches_time ON matches(match_time);
`

function ensureColumns() {
  const info = all('PRAGMA table_info(match_details)').map((r) => r.name)
  const add = [
    ['gold_ratio', 'REAL'],
    ['damage_per_min', 'REAL'],
    ['gold_per_min', 'REAL'],
    ['damage_tank_ratio', 'REAL'],
    ['economy_rate', 'REAL'],
    ['kill_participation', 'REAL'],
    ['death_cost', 'REAL'],
    ['ward_per_min', 'REAL'],
    ['vision_gold', 'REAL'],
    ['assist_ratio', 'REAL'],
    ['tags', 'TEXT'],
    // 两套评分模型并存：同一份基础数据，各自算分、各自落库，访客看哪套读哪套
    ['score_default', 'REAL'],
    ['score_optimized', 'REAL'],
    ['rank_default', 'INTEGER'],
    ['rank_optimized', 'INTEGER'],
    ['detail_default', 'TEXT'],
    ['detail_optimized', 'TEXT'],
    ['tags_default', 'TEXT'],
    ['tags_optimized', 'TEXT']
  ]
  let added = 0
  for (const [name, type] of add) {
    if (!info.includes(name)) {
      run(`ALTER TABLE match_details ADD COLUMN ${name} ${type}`)
      added++
    }
  }
  const detailAdded = added
  // 选手（人）与游戏账号的绑定列
  const pinfo = all('PRAGMA table_info(players)').map((r) => r.name)
  if (!pinfo.includes('person_id')) {
    run('ALTER TABLE players ADD COLUMN person_id INTEGER')
    added++
  }
  return { added, detailAdded }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function nowStr() {  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

async function init(dataDir) {
  if (db) return
  SQL = await initSqlJs({
    locateFile: (file) => path.join(path.dirname(require.resolve('sql.js')), file)
  })
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true })
  dbFile = path.join(dataDir, 'civilwar.db')
  if (fs.existsSync(dbFile)) {
    const buf = fs.readFileSync(dbFile)
    db = new SQL.Database(new Uint8Array(buf))
  } else {
    db = new SQL.Database()
  }
  db.run(SCHEMA)
  const { detailAdded } = ensureColumns()
  ensureDefaults()
  syncChampionLibrary()
  save()
  // 评分体系升级（1.x 归一化 → 2.0 阈值 → 3.0 位置校准）：整库重算，只更新评分/明细列
  try {
    ensureScoringReady()
  } catch (e) {
    console.error('评分体系升级重算失败:', e.message)
  }
  // 旧库升级 / 两套模型列没写全：启动时补齐（必须在标定载入之后算，否则分数会用文档阈值）
  let needRecalc = detailAdded > 0
  if (!needRecalc) {
    try {
      const miss = one(
        'SELECT COUNT(*) AS c FROM match_details WHERE score_default IS NULL OR score_optimized IS NULL'
      )
      needRecalc = !!(miss && miss.c > 0)
    } catch (e) {
      needRecalc = true
    }
  }
  if (needRecalc) {
    try {
      recalcAll()
    } catch (e) {
      console.error('升级后重算失败:', e.message)
    }
  }
}

/** 每个评分模型各自一套标定，互不覆盖 */
function calibKeysOf(modelId) {
  return modelId === 'optimized'
    ? { calib: 'scoring_calib_optimized', pos: 'pos_calib_optimized', version: 'scoring_version_optimized' }
    : { calib: 'scoring_calib', pos: 'pos_calib', version: 'scoring_version' }
}

/** 载入运行时参数：分位阈值表 + 位置标准化参数（每次评分前都要有） */
function loadRuntime() {
  const s = getSettings()
  // 评分模型（默认 default；优化模型 optimized）
  const modelId = s.scoring_model || 'default'
  setModel(modelId)
  const keys = calibKeysOf(modelId)
  if (modelId === 'optimized') {
    setCalibration(null)
    setV4Calibration(s[keys.calib] || null)
  } else {
    setV4Calibration(null)
    setCalibration(s[keys.calib] || null)
  }
  const pc = s[keys.pos] && s[keys.pos].k ? s[keys.pos] : null
  POS_K = pc
  // 评分调参（位置差保留比例、胜负系数幅度）
  const tuning = s.scoring_tuning || {}
  CURRENT_POS_KEEP = tuning.posKeep != null ? clampNum(tuning.posKeep, 0, 1) : POS_KEEP
  setWinMod(tuning.winMod != null ? clampNum(tuning.winMod, 0, 0.3) : WIN_DELTA)
  return { calib: s[keys.calib] || null, posK: POS_K, tuning }
}

// ---------------- 双模型并存 ----------------
// 每个访客可以在页面上选 3.0 / 4.0，两套分数必须同时存在库里，不能互相覆盖。
// 命名后缀：default → 3.0，optimized → 4.0。
function modelSuffix(modelId) {
  return modelId === 'optimized' ? 'optimized' : 'default'
}

/** 把运行时切到指定模型（标定、位置系数、胜负系数都跟着换） */
function activateModelRuntime(modelId) {
  const s = getSettings()
  const id = modelId === 'optimized' ? 'optimized' : 'default'
  const keys = calibKeysOf(id)
  setModel(id)
  if (id === 'optimized') {
    setCalibration(null)
    setV4Calibration(s[keys.calib] || null)
  } else {
    setV4Calibration(null)
    setCalibration(s[keys.calib] || null)
  }
  POS_K = s[keys.pos] && s[keys.pos].k ? s[keys.pos] : null
  const tuning = s.scoring_tuning || {}
  CURRENT_POS_KEEP = id === 'optimized' ? 0 : tuning.posKeep != null ? clampNum(tuning.posKeep, 0, 1) : POS_KEEP
  setWinMod(tuning.winMod != null ? clampNum(tuning.winMod, 0, 0.3) : WIN_DELTA)
  return { weights: s.weights || DEFAULT_TEMPLATES, posK: POS_K }
}

function modelSql(modelId) {
  const suffix = modelSuffix(modelId)
  return {
    score: `COALESCE(d.score_${suffix}, d.comprehensive_score)`,
    rank: `COALESCE(d.rank_${suffix}, d.match_rank)`,
    detail: `COALESCE(d.detail_${suffix}, d.score_detail)`,
    tags: `COALESCE(d.tags_${suffix}, d.tags)`
  }
}

function isValidModel(modelId) {
  return modelId === 'default' || modelId === 'optimized'
}

/** 请求没带 model 时，用管理员设置的默认模型 */
function resolveModel(modelId) {
  if (isValidModel(modelId)) return modelId
  const s = getSettings()
  return isValidModel(s.scoring_model) ? s.scoring_model : 'default'
}


/**
 * 位置差保留比例 / 胜负系数是否与当前已标定结果不一致（一致才不用重算）
 */
function tuningStale(posRow) {
  let pc = null
  try {
    pc = posRow ? JSON.parse(posRow.value) : null
  } catch (_) {
    return true
  }
  if (!pc) return true
  if (pc.win_delta == null) return true
  if ((pc.model || 'default') !== currentModelId()) return true
  // 优化模型固定不保留位置差
  if (currentModelId() === 'optimized') {
    if (Math.abs(clampNum(pc.pos_keep, 0, 1)) > 1e-6) return true
    if (Math.abs(clampNum(pc.win_delta, 0, 0.15) - getWinMod().delta) > 1e-6) return true
    return false
  }
  if (Math.abs(clampNum(pc.pos_keep, 0, 1) - CURRENT_POS_KEEP) > 1e-6) return true
  if (Math.abs(clampNum(pc.win_delta, 0, 0.3) - getWinMod().delta) > 1e-6) return true
  return false
}

/**
 * 保证当前库是「权重 v3 + 分位标定 + 位置校准」状态：
 * 权重版本或评分版本不对就整库重新标定
 * @returns {Object} { recalibrated: boolean }
 */
function ensureScoringReady() {
  loadRuntime()
  const wRow = one("SELECT value FROM settings WHERE key='weights'")
  let weightStale = true
  if (wRow) {
    try {
      weightStale = JSON.parse(wRow.value).version !== 3
    } catch (_) {
      weightStale = true
    }
  }
  if (weightStale) {
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
      'weights',
      JSON.stringify(DEFAULT_TEMPLATES)
    ])
    save()
  }
  const modelId = currentModelId()
  const keys = calibKeysOf(modelId)
  const ver = one('SELECT value FROM settings WHERE key=?', [keys.version])
  const calibRow = one('SELECT value FROM settings WHERE key=?', [keys.calib])
  const posRow = one('SELECT value FROM settings WHERE key=?', [keys.pos])
  const wantVer = modelId === 'optimized' ? V4_VERSION : SCORING_VERSION
  const stale = !ver || ver.value !== wantVer || weightStale || !calibRow || !posRow || tuningStale(posRow)
  if (!stale) return { recalibrated: false }
  recalibrate()
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
    keys.version,
    wantVer
  ])
  save()
  return { recalibrated: true }
}

function save() {
  if (!db || !dbFile) return
  const data = Buffer.from(db.export())
  const tmp = dbFile + '.tmp'
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, dbFile)
}

function all(sql, params = []) {
  const stmt = db.prepare(sql)
  try {
    stmt.bind(params)
    const rows = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    return rows
  } finally {
    stmt.free()
  }
}

function one(sql, params = []) {
  const rows = all(sql, params)
  return rows[0] || null
}

function run(sql, params = []) {
  db.run(sql, params)
}

function lastId() {
  const r = db.exec('SELECT last_insert_rowid() AS id')
  return r[0].values[0][0]
}

function ensureDefaults() {
  const cnt = one('SELECT COUNT(*) AS c FROM champions')
  if (!cnt || cnt.c === 0) {
    for (const [name, alias] of championData) {
      if (!name) continue
      db.run('INSERT OR IGNORE INTO champions (champion_name, alias) VALUES (?, ?)', [name, alias || ''])
    }
  }
  const season = one("SELECT COUNT(*) AS c FROM seasons")
  if (!season || season.c === 0) {
    db.run('INSERT OR IGNORE INTO seasons (name, create_time) VALUES (?, ?)', ['default', nowStr()])
  }
  const w = one("SELECT value FROM settings WHERE key='weights'")
  if (!w) {
    db.run('INSERT INTO settings (key, value) VALUES (?, ?)', ['weights', JSON.stringify(DEFAULT_TEMPLATES)])
  }
}

function aliasTokens(value) {
  const seen = new Set()
  return String(value || '')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => {
      if (!token || seen.has(token)) return false
      seen.add(token)
      return true
    })
}

/**
 * 增量同步内置英雄库。
 * 只新增缺失英雄、补充别名；绝不修改已有 champion_name，避免历史对局失配。
 * 对「烈娜塔」「维鲁斯」「卡牌」这类历史短名，通过别名匹配到已有记录，不重复插入。
 */
function syncChampionLibrary() {
  const rows = all('SELECT champion_id, champion_name, alias FROM champions')
  const byName = new Map()
  const byAlias = new Map()
  for (const row of rows) {
    const name = String(row.champion_name || '').trim()
    if (!name) continue
    byName.set(name, row)
    for (const token of aliasTokens(row.alias)) {
      if (!byAlias.has(token)) byAlias.set(token, row)
    }
  }

  let inserted = 0
  let updated = 0
  for (const [rawName, rawAlias] of championData) {
    const name = String(rawName || '').trim()
    if (!name) continue
    const dataAliases = aliasTokens(rawAlias)
    let row = byName.get(name)

    if (!row) {
      for (const token of dataAliases) {
        const candidate = byName.get(token) || byAlias.get(token)
        if (candidate) {
          row = candidate
          break
        }
      }
    }

    if (!row) {
      const alias = dataAliases.join(' ')
      run('INSERT INTO champions (champion_name, alias) VALUES (?, ?)', [name, alias])
      row = { champion_id: lastId(), champion_name: name, alias }
      byName.set(name, row)
      for (const token of dataAliases) {
        if (!byAlias.has(token)) byAlias.set(token, row)
      }
      inserted++
      continue
    }

    let alias = String(row.alias || '').trim()
    const addAlias = (token) => {
      const value = String(token || '').trim()
      if (value && !alias.includes(value)) {
        alias = alias ? `${alias} ${value}` : value
      }
    }
    // 内置标准名与历史库不同（如 崔斯特 / 卡牌）时，把内置标准名作为别名补入
    if (name !== row.champion_name) addAlias(name)
    for (const token of dataAliases) addAlias(token)
    if (alias !== String(row.alias || '').trim()) {
      run('UPDATE champions SET alias = ? WHERE champion_id = ?', [alias, row.champion_id])
      row.alias = alias
      for (const token of alias.split(/\s+/)) {
        if (!byAlias.has(token)) byAlias.set(token, row)
      }
      updated++
    }
  }

  if (inserted || updated) {
    console.log(`英雄库同步完成：新增 ${inserted} 个英雄，补充 ${updated} 个英雄的别名`)
  }
}

// ---------------- 英雄字典 ----------------
function listChampions() {
  return all('SELECT champion_id, champion_name, alias FROM champions ORDER BY champion_name')
}

function addChampion({ name, alias } = {}) {
  const n = String(name || '').trim()
  if (!n) throw new Error('英雄名称不能为空')
  const exist = one('SELECT * FROM champions WHERE champion_name = ?', [n])
  if (exist) throw new Error('该英雄已存在')
  run('INSERT INTO champions (champion_name, alias) VALUES (?, ?)', [n, alias || ''])
  save()
  return { ok: true }
}

function updateChampion({ id, name, alias } = {}) {
  run('UPDATE champions SET champion_name = ?, alias = ? WHERE champion_id = ?', [name, alias || '', id])
  // 同步历史明细里的英雄名，避免数据不一致
  save()
  return { ok: true }
}

function deleteChampion(id) {
  run('DELETE FROM champions WHERE champion_id = ?', [id])
  save()
  return { ok: true }
}

// ---------------- 选手解析（模糊去重） ----------------
function resolvePlayerId(name, tag, displayName) {
  const clean = String(name || '').trim()
  if (!clean) return { player_id: `未知#${Date.now()}`, matched: false }
  const exact = one('SELECT * FROM players WHERE player_id = ?', [clean])
  if (exact) return { player_id: exact.player_id, matched: true }
  // 同尾号 + 名字相似 → 视为同一人（OCR 常见错字）
  if (tag) {
    const candidates = all('SELECT * FROM players WHERE tag = ?', [tag])
    let best = null
    for (const c of candidates) {
      const s = similarity(c.player_id, clean)
      if (!best || s > best.s) best = { c, s }
    }
    if (best && best.s >= 0.6) {
      return { player_id: best.c.player_id, matched: true, fuzzy: true, score: best.s }
    }
  }
  return { player_id: clean, matched: false }
}

// 写入进阶指标（列已存在，单独 UPDATE 以兼容旧库结构）
function fillDetailMetrics(matchId, pid, p) {
  run(
    `UPDATE match_details SET gold_ratio=?, damage_per_min=?, gold_per_min=?, damage_tank_ratio=?, economy_rate=?,
      kill_participation=?, death_cost=?, ward_per_min=?, vision_gold=?, assist_ratio=?, tags=?
     WHERE match_id=? AND player_id=?`,
    [
      p.gold_ratio ?? null,
      p.damage_per_min ?? null,
      p.gold_per_min ?? null,
      p.damage_tank_ratio ?? null,
      p.economy_rate ?? null,
      p.kill_participation ?? null,
      p.death_cost ?? null,
      p.ward_per_min ?? null,
      p.vision_gold ?? null,
      p.assist_ratio ?? null,
      JSON.stringify(p.tags || []),
      matchId,
      pid
    ]
  )
}
// ---------------- 对局 ----------------
function saveMatch(payload) {
  const settings = getSettings()
  const weights = settings.weights || {}
  const players = payload.players || []
  if (!players.length) throw new Error('没有选手数据')

  // 重复对局检测
  const dup = one(
    'SELECT match_id FROM matches WHERE match_time = ? AND duration = ? AND team_red_kills = ? AND team_blue_kills = ?',
    [payload.match_time, payload.duration, payload.team_red_kills, payload.team_blue_kills]
  )
  if (dup && !payload.force) {
    return { duplicate: true, match_id: dup.match_id }
  }

  const computed = computeMatchMetrics(
    players.map((p) => ({
      ...p,
      // 兼容两种字段命名：前端/OCR 用 team_participation，指标引擎用 participation
      participation: p.participation != null ? p.participation : p.team_participation,
      ward: p.ward != null ? p.ward : p.ward_placed
    })),
    weights,
    { duration: payload.duration, calibK: POS_K }
  )

  db.run('BEGIN')
  try {
    run(
      `INSERT INTO matches (match_time, duration, team_red_kills, team_blue_kills, screenshot_base_path,
        screenshot_advanced_path, season, create_time, notes) VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        payload.match_time || null,
        payload.duration || null,
        payload.team_red_kills || 0,
        payload.team_blue_kills || 0,
        payload.screenshot_base_path || null,
        payload.screenshot_advanced_path || null,
        payload.season || 'default',
        nowStr(),
        payload.notes || ''
      ]
    )
    const matchId = lastId()

    const playerMatches = []
    for (const p of computed) {
      const resolved = resolvePlayerId(p.player_id || p.name, p.tag, p.display_name)
      const pid = resolved.player_id
      if (resolved.fuzzy) playerMatches.push({ from: p.name || p.player_id, to: pid })
      const now = nowStr()
      const exist = one('SELECT * FROM players WHERE player_id = ?', [pid])
      if (!exist) {
        run('INSERT INTO players (player_id, display_name, tag, create_time, last_seen) VALUES (?,?,?,?,?)', [
          pid,
          p.display_name || p.name_text || pid,
          p.tag || '',
          now,
          now
        ])
      } else {
        const updates = { last_seen: now }
        if (p.tag && !exist.tag) updates.tag = p.tag
        if (p.display_name && (!exist.display_name || exist.display_name.length < p.display_name.length)) {
          updates.display_name = p.display_name
        }
        const sets = Object.keys(updates)
          .map((k) => `${k} = ?`)
          .join(', ')
        run(`UPDATE players SET ${sets} WHERE player_id = ?`, [...Object.values(updates), pid])
      }

      // 录入时填了选手名 → 自动建档并绑定该账号
      if (p.person_name && String(p.person_name).trim()) {
        const personId = ensurePersonByName(p.person_name)
        if (personId) run('UPDATE players SET person_id = ? WHERE player_id = ?', [personId, pid])
      }

      run(
        `INSERT INTO match_details (match_id, player_id, champion_name, position, is_win, is_mvp, kills, deaths,
          assists, gold, damage, damage_taken, team_participation, ward_placed, score, damage_ratio, tank_ratio,
          damage_conversion, tank_conversion, kda_factor, comprehensive_score, match_rank, score_detail)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          matchId,
          pid,
          p.champion_name || null,
          p.position || null,
          p.is_win ? 1 : 0,
          p.is_mvp ? 1 : 0,
          p.kills || 0,
          p.deaths || 0,
          p.assists || 0,
          p.gold || 0,
          p.damage || 0,
          p.damage_taken != null ? p.damage_taken : null,
          p.participation != null ? p.participation : null,
          p.ward != null ? p.ward : null,
          p.score != null ? p.score : null,
          p.damage_ratio ?? null,
          p.tank_ratio ?? null,
          p.damage_conversion ?? null,
          p.tank_conversion ?? null,
          p.kda_factor ?? null,
          p.comprehensive_score ?? null,
          p.match_rank ?? null,
          JSON.stringify(p.score_detail || {})
        ]
      )
      fillDetailMetrics(matchId, pid, p)
    }

    // 两套模型都要有分：重算本局，主模型刷新公共列，另一套写自己的列
    recalcOne(matchId)

    db.run('COMMIT')
    save()
    return { ok: true, match_id: matchId, player_matches: playerMatches }
  } catch (e) {
    try {
      db.run('ROLLBACK')
    } catch (_) {
      /* ignore */
    }
    throw e
  }
}

function listMatches({ keyword, season, champion, player, position, limit = 200, offset = 0, summaryOnly = false } = {}) {
  const where = []
  const params = []
  let join = ''
  if (keyword) {
    where.push(
      `(m.match_time LIKE ? OR EXISTS (
        SELECT 1 FROM match_details d2
        LEFT JOIN players p2 ON p2.player_id = d2.player_id
        LEFT JOIN persons pr2 ON pr2.person_id = p2.person_id
        WHERE d2.match_id = m.match_id
          AND (d2.player_id LIKE ? OR p2.display_name LIKE ? OR pr2.person_name LIKE ?)))`
    )
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  if (season && season !== 'all') {
    where.push('m.season = ?')
    params.push(season)
  }
  if (champion) {
    join += ' JOIN match_details dc ON dc.match_id = m.match_id AND dc.champion_name = ?'
    params.push(champion)
  }
  if (player) {
    join += ' JOIN match_details dp ON dp.match_id = m.match_id AND dp.player_id = ?'
    params.push(player)
  }
  if (position) {
    join += ' JOIN match_details dpos ON dpos.match_id = m.match_id AND dpos.position = ?'
    params.push(position)
  }
  const sql = `SELECT DISTINCT m.* FROM matches m ${join} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY m.match_time DESC, m.match_id DESC LIMIT ? OFFSET ?`
  const rows = all(sql, [...params, limit, offset])
  const total = one(
    `SELECT COUNT(DISTINCT m.match_id) AS c FROM matches m ${join} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
    params
  )
  // 列表页只取轻量阵容摘要；详情页再单独查完整明细
  if (rows.length) {
    const ids = rows.map((r) => r.match_id)
    const ph = ids.map(() => '?').join(',')
    const details = all(
      `SELECT d.match_id, d.player_id, p.display_name, pr.person_name,
        d.champion_name, d.position, d.is_win, d.is_mvp, d.comprehensive_score
       FROM match_details d
       LEFT JOIN players p ON p.player_id = d.player_id
       LEFT JOIN persons pr ON pr.person_id = p.person_id
       WHERE d.match_id IN (${ph})
       ORDER BY d.is_win ASC, d.match_rank ASC`,
      ids
    ).map((d) => ({
      ...d,
      display_name: d.person_name || displayOf(d.display_name) || d.player_id,
      name: d.person_name || displayOf(d.display_name) || d.player_id
    }))
    const grouped = {}
    for (const d of details) {
      if (!grouped[d.match_id]) grouped[d.match_id] = []
      grouped[d.match_id].push(d)
    }
    rows.forEach((r) => {
      const list = grouped[r.match_id] || []
      r.lineup = list.map((d) => ({
        player_id: d.player_id,
        name: d.name,
        display_name: d.display_name,
        champion_name: d.champion_name,
        position: d.position,
        is_win: d.is_win,
        is_mvp: d.is_mvp,
        comprehensive_score: d.comprehensive_score
      }))
      r.player_count = list.length
      const scores = list
        .map((d) => Number(d.comprehensive_score))
        .filter((v) => Number.isFinite(v) && v > 0)
      r.avg_score = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
      const mvp = list.find((d) => d.is_mvp) || null
      r.mvp_name = mvp ? mvp.name : null
      r.mvp_champion = mvp ? mvp.champion_name : null
      if (!summaryOnly) r.details = list
    })
  }
  return { rows, total: total ? total.c : 0 }
}

function getMatch(matchId) {
  const match = one('SELECT * FROM matches WHERE match_id = ?', [matchId])
  if (!match) return null
  const details = all(
    `SELECT d.*, p.display_name, pr.person_name FROM match_details d
     LEFT JOIN players p ON p.player_id = d.player_id
     LEFT JOIN persons pr ON pr.person_id = p.person_id
     WHERE d.match_id = ? ORDER BY d.is_win ASC, d.match_rank ASC`,
    [matchId]
  )
  return {
    match,
    details: details.map((d) => ({
      ...d,
      display_name: d.person_name || displayOf(d.display_name || d.player_id),
      name: d.person_name || displayOf(d.display_name || d.player_id)
    }))
  }
}

function deleteMatch(matchId) {
  run('DELETE FROM match_details WHERE match_id = ?', [matchId])
  run('DELETE FROM matches WHERE match_id = ?', [matchId])
  save()
  return { ok: true }
}

function updateMatch({ matchId, ...payload } = {}) {
  const existing = one('SELECT * FROM matches WHERE match_id = ?', [matchId])
  if (!existing) throw new Error('对局不存在')
  const settings = getSettings()
  const computed = computeMatchMetrics(
    (payload.players || []).map((p) => ({ ...p })),
    settings.weights || {},
    { duration: payload.duration, calibK: POS_K }
  )
  db.run('BEGIN')
  try {
    run(
      'UPDATE matches SET match_time=?, duration=?, team_red_kills=?, team_blue_kills=?, season=?, notes=? WHERE match_id=?',
      [
        payload.match_time,
        payload.duration,
        payload.team_red_kills,
        payload.team_blue_kills,
        payload.season || existing.season,
        payload.notes || '',
        matchId
      ]
    )
    run('DELETE FROM match_details WHERE match_id = ?', [matchId])
    for (const p of computed) {
      const pid = p.player_id || p.name
      run('INSERT OR IGNORE INTO players (player_id, display_name, tag, create_time, last_seen) VALUES (?,?,?,?,?)', [
        pid,
        p.display_name || p.name_text || pid,
        p.tag || '',
        nowStr(),
        nowStr()
      ])
      if (p.person_name && String(p.person_name).trim()) {
        const personId = ensurePersonByName(p.person_name)
        if (personId) run('UPDATE players SET person_id = ? WHERE player_id = ?', [personId, pid])
      }
      run(
        `INSERT INTO match_details (match_id, player_id, champion_name, position, is_win, is_mvp, kills, deaths,
          assists, gold, damage, damage_taken, team_participation, ward_placed, score, damage_ratio, tank_ratio,
          damage_conversion, tank_conversion, kda_factor, comprehensive_score, match_rank, score_detail)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          matchId,
          pid,
          p.champion_name || null,
          p.position || null,
          p.is_win ? 1 : 0,
          p.is_mvp ? 1 : 0,
          p.kills || 0,
          p.deaths || 0,
          p.assists || 0,
          p.gold || 0,
          p.damage || 0,
          p.damage_taken != null ? p.damage_taken : null,
          p.participation != null ? p.participation : null,
          p.ward != null ? p.ward : null,
          p.score != null ? p.score : null,
          p.damage_ratio ?? null,
          p.tank_ratio ?? null,
          p.damage_conversion ?? null,
          p.tank_conversion ?? null,
          p.kda_factor ?? null,
          p.comprehensive_score ?? null,
          p.match_rank ?? null,
          JSON.stringify(p.score_detail || {})
        ]
      )
      fillDetailMetrics(matchId, pid, p)
    }
    // 重建明细后按两套模型一起重算
    recalcOne(matchId)
    db.run('COMMIT')
    save()
    return { ok: true }
  } catch (e) {
    try {
      db.run('ROLLBACK')
    } catch (_) {
      /* ignore */
    }
    throw e
  }
}

// ---------------- 单局编辑 ----------------
// 只更新既有的 match_details 行（不增不删）；截图路径保留，允许修正选手 ID 与该账号绑定的选手
function recalcOne(matchId) {
  const m = one('SELECT match_id, duration FROM matches WHERE match_id = ?', [matchId])
  if (!m) return 0
  const details = all('SELECT * FROM match_details WHERE match_id = ?', [matchId])
  if (!details.length) return 0
  const active = currentModelId()
  const models = [active, active === 'optimized' ? 'default' : 'optimized']
  const snap = runtimeSnapshot()
  for (const mid of models) {
    const rt = activateModelRuntime(mid)
    const players = details.map((d) => ({
      team: d.is_win ? 'blue' : 'red',
      is_win: d.is_win,
      position: d.position,
      champion_name: d.champion_name,
      damage: d.damage,
      damage_taken: d.damage_taken,
      gold: d.gold,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      participation: d.team_participation,
      ward: d.ward_placed
    }))
    computeMatchMetrics(players, rt.weights || {}, { duration: m.duration, calibK: POS_K })
    details.forEach((d, i) => writeDetailScores(d.detail_id, players[i], mid, mid === active))
  }
  restoreRuntime(snap)
  return details.length
}

function saveMatchEdit({ matchId, match = {}, details = [] } = {}) {
  const existing = one('SELECT * FROM matches WHERE match_id = ?', [matchId])
  if (!existing) throw new Error('对局不存在')
  const numOrNull = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v))

  db.run('BEGIN')
  try {
    run('UPDATE matches SET match_time=?, duration=?, season=?, notes=? WHERE match_id=?', [
      match.match_time === undefined ? existing.match_time : match.match_time || null,
      match.duration === undefined ? existing.duration : numOrNull(match.duration),
      match.season || existing.season,
      match.notes === undefined ? existing.notes : match.notes || '',
      matchId
    ])

    // 本局现有明细（含当前账号绑定的选手名），用来判断 ID / 绑定是否变化
    const currentRows = all(
      `SELECT d.detail_id, d.player_id, pr.person_name
       FROM match_details d
       LEFT JOIN players p ON p.player_id = d.player_id
       LEFT JOIN persons pr ON pr.person_id = p.person_id
       WHERE d.match_id = ?`,
      [matchId]
    )
    const currentById = new Map(currentRows.map((r) => [Number(r.detail_id), r]))

    // 先整理每行的最终选手 ID 与绑定，统一校验非空、同局不重复
    const edits = []
    const finalPids = new Map()
    const seenDetail = new Set()
    for (const d of details) {
      const id = Number(d.detail_id)
      const cur = currentById.get(id)
      if (!cur || seenDetail.has(id)) continue
      seenDetail.add(id)
      const hasPid = d.player_id !== undefined && d.player_id !== null
      const pid = hasPid ? String(d.player_id).trim() : String(cur.player_id || '').trim()
      if (!pid) throw new Error('选手 ID 不能为空')
      if (!finalPids.has(pid)) finalPids.set(pid, [])
      finalPids.get(pid).push(id)
      edits.push({
        detail: d,
        id,
        oldPid: cur.player_id,
        pid,
        oldPerson: cur.person_name || '',
        hasPerson: d.person_name !== undefined && d.person_name !== null,
        personName: d.person_name == null ? '' : String(d.person_name).trim()
      })
    }
    // 本次未提交的行沿用原 ID，也纳入重复校验
    for (const cur of currentRows) {
      const id = Number(cur.detail_id)
      if (seenDetail.has(id)) continue
      const pid = String(cur.player_id || '').trim()
      if (!finalPids.has(pid)) finalPids.set(pid, [])
      finalPids.get(pid).push(id)
    }
    for (const [pid, ids] of finalPids) {
      if (ids.length > 1) throw new Error(`本局有两名选手使用了相同的选手 ID：${pid}`)
    }

    const changedOldPids = new Set()
    for (const e of edits) {
      const d = e.detail
      if (e.pid !== e.oldPid) {
        if (e.oldPid) changedOldPids.add(e.oldPid)
        const now = nowStr()
        const exist = one('SELECT player_id FROM players WHERE player_id = ?', [e.pid])
        if (!exist) {
          run('INSERT INTO players (player_id, display_name, tag, create_time, last_seen) VALUES (?,?,?,?,?)', [
            e.pid,
            e.pid,
            '',
            now,
            now
          ])
        } else {
          run('UPDATE players SET last_seen = ? WHERE player_id = ?', [now, e.pid])
        }
      }
      run(
        `UPDATE match_details SET player_id=?, champion_name=?, position=?, is_win=?, is_mvp=?, kills=?, deaths=?,
           assists=?, gold=?, damage=?, damage_taken=?, team_participation=?, ward_placed=?
         WHERE detail_id=?`,
        [
          e.pid,
          d.champion_name || null,
          d.position || null,
          d.is_win ? 1 : 0,
          d.is_mvp ? 1 : 0,
          Number(d.kills) || 0,
          Number(d.deaths) || 0,
          Number(d.assists) || 0,
          Number(d.gold) || 0,
          Number(d.damage) || 0,
          numOrNull(d.damage_taken),
          numOrNull(d.team_participation),
          numOrNull(d.ward_placed),
          e.id
        ]
      )
      // 选手绑定（账号 → 选手，全局生效）：选了人就绑定/改绑；主动清空则解绑
      if (e.hasPerson) {
        if (e.personName) {
          const personId = ensurePersonByName(e.personName)
          if (personId) run('UPDATE players SET person_id = ? WHERE player_id = ?', [personId, e.pid])
        } else if (e.pid === e.oldPid || e.oldPerson) {
          run('UPDATE players SET person_id = NULL WHERE player_id = ?', [e.pid])
        }
      }
    }

    // 改 ID 后，旧 ID 若已经没有任何对局，顺手清掉这个空账号，避免留下错号
    for (const oldPid of changedOldPids) {
      const still = one('SELECT 1 AS x FROM match_details WHERE player_id = ? LIMIT 1', [oldPid])
      if (!still) run('DELETE FROM players WHERE player_id = ?', [oldPid])
    }

    // 顶部比分按本局各阵营击杀合计同步，避免与明细不一致
    const sums = one(
      `SELECT SUM(CASE WHEN is_win = 0 THEN kills ELSE 0 END) AS red,
              SUM(CASE WHEN is_win = 1 THEN kills ELSE 0 END) AS blue
       FROM match_details WHERE match_id = ?`,
      [matchId]
    )
    run('UPDATE matches SET team_red_kills=?, team_blue_kills=? WHERE match_id=?', [
      sums?.red || 0,
      sums?.blue || 0,
      matchId
    ])

    recalcOne(matchId)
    db.run('COMMIT')
    save()
  } catch (e) {
    try {
      db.run('ROLLBACK')
    } catch (_) {
      /* ignore */
    }
    throw e
  }
  return { ok: true, data: getMatch(matchId) }
}

// ---------------- 统计 ----------------
const METRIC_COLUMNS = {
  games: 'games',
  wins: 'wins',
  win_rate: 'g.win_rate',
  avg_kills: 'g.avg_kills',
  avg_deaths: 'g.avg_deaths',
  avg_assists: 'g.avg_assists',
  avg_kda: 'g.avg_kda',
  avg_damage: 'g.avg_damage',
  avg_tank: 'g.avg_tank',
  avg_participation: 'g.avg_participation',
  avg_score: 'g.avg_score',
  mvp_count: 'g.mvp_count',
  avg_damage_ratio: 'g.avg_damage_ratio',
  avg_tank_ratio: 'g.avg_tank_ratio',
  avg_damage_conversion: 'g.avg_damage_conversion',
  avg_tank_conversion: 'g.avg_tank_conversion',
  avg_gold: 'g.avg_gold',
  avg_ward: 'g.avg_ward',
  avg_economy: 'g.avg_economy',
  avg_damage_per_min: 'g.avg_damage_per_min',
  avg_ward_per_min: 'g.avg_ward_per_min'
}

function buildGroupQuery({ season, position, champion, player, person, minGames = 1, model = 'default' } = {}) {
  const scoreExpr = modelSql(model).score
  const where = []
  const params = []
  if (season && season !== 'all') {
    where.push('m.season = ?')
    params.push(season)
  }
  if (position && position !== 'all') {
    where.push('d.position = ?')
    params.push(position)
  }
  if (champion && champion !== 'all') {
    where.push('d.champion_name = ?')
    params.push(champion)
  }
  if (player) {
    where.push('d.player_id = ?')
    params.push(player)
  }
  if (person) {
    where.push('p.person_id = ?')
    params.push(person)
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const whereParams = params.slice()
  const having = minGames > 1 ? 'HAVING games >= ?' : ''
  if (minGames > 1) params.push(minGames)
  // 分组键：已绑定选手按人聚合，未绑定账号各自成组
  const sql = `
    SELECT
      CASE WHEN p.person_id IS NULL THEN 'A:' || d.player_id ELSE 'P:' || p.person_id END AS group_key,
      MAX(p.person_id) AS person_id,
      CASE WHEN MAX(p.person_id) IS NULL THEN MAX(d.player_id) ELSE NULL END AS account_id,
      MAX(pr.person_name) AS person_name,
      MAX(p.display_name) AS display_name,
      MAX(d.player_id) AS player_id,
      COUNT(*) AS games,
      SUM(d.is_win) AS wins,
      ROUND(SUM(d.is_win) * 100.0 / COUNT(*), 1) AS win_rate,
      ROUND(AVG(d.kills), 2) AS avg_kills,
      ROUND(AVG(d.deaths), 2) AS avg_deaths,
      ROUND(AVG(d.assists), 2) AS avg_assists,
      ROUND(AVG(d.kda_factor), 2) AS avg_kda,
      ROUND(AVG(d.damage), 0) AS avg_damage,
      ROUND(AVG(d.damage_taken), 0) AS avg_tank,
      ROUND(AVG(d.team_participation), 1) AS avg_participation,
      ROUND(AVG(${scoreExpr}), 1) AS avg_score,
      SUM(d.is_mvp) AS mvp_count,
      ROUND(AVG(d.damage_ratio), 1) AS avg_damage_ratio,
      ROUND(AVG(d.tank_ratio), 1) AS avg_tank_ratio,
      ROUND(AVG(d.damage_conversion), 1) AS avg_damage_conversion,
      ROUND(AVG(d.tank_conversion), 1) AS avg_tank_conversion,
      ROUND(AVG(d.gold), 0) AS avg_gold,
      ROUND(AVG(d.ward_placed), 1) AS avg_ward,
      ROUND(AVG(d.economy_rate), 2) AS avg_economy,
      ROUND(AVG(d.damage_per_min), 0) AS avg_damage_per_min,
      ROUND(AVG(d.ward_per_min), 2) AS avg_ward_per_min
    FROM match_details d
    JOIN matches m ON m.match_id = d.match_id
    LEFT JOIN players p ON p.player_id = d.player_id
    LEFT JOIN persons pr ON pr.person_id = p.person_id
    ${whereSql}
    GROUP BY group_key
    ${having}
  `
  return { sql, params, whereSql, whereParams }
}

// 分组键：已绑定选手按人聚合，未绑定账号各自成组（与 buildGroupQuery 保持一致）
const GROUP_KEY_SQL = `CASE WHEN p.person_id IS NULL THEN 'A:' || d.player_id ELSE 'P:' || p.person_id END`

/**
 * 一次性补齐「选手 → 常用英雄」，按场次降序取前 N 个，并带该英雄的个人胜率
 * 只多查一次全表分组，不改变原有聚合口径
 */
function attachChampions(rows, whereSql, whereParams, topN = 3) {
  if (!rows.length) return rows
  const list = all(
    `SELECT ${GROUP_KEY_SQL} AS group_key,
            d.champion_name AS champion,
            COUNT(*) AS games,
            SUM(d.is_win) AS wins
     FROM match_details d
     JOIN matches m ON m.match_id = d.match_id
     LEFT JOIN players p ON p.player_id = d.player_id
     ${whereSql}
     GROUP BY group_key, d.champion_name
     ORDER BY group_key, games DESC, wins DESC, d.champion_name`,
    whereParams || []
  )
  const map = {}
  for (const it of list) {
    const cur = (map[it.group_key] = map[it.group_key] || [])
    cur.push({
      champion: it.champion,
      games: it.games,
      wins: it.wins,
      win_rate: it.games ? Math.round((it.wins * 100) / it.games) : 0
    })
  }
  rows.forEach((r) => {
    const pool = map[r.group_key] || []
    // 「常用」= 至少玩过 2 场；全都只玩 1 场的人（比如辅助轮换英雄）单独标记为英雄分散
    const steady = pool.filter((c) => c.games >= 2)
    r.champ_count = pool.length
    r.champions_sparse = pool.length > 0 && steady.length === 0
    r.champions = (steady.length ? steady : pool).slice(0, topN)
  })
  return rows
}

// 一次性补齐「选手 → 常用位置」，按场次降序取前 N 个位置
function attachPositions(rows, whereSql, whereParams, topN = 3) {
  if (!rows.length) return rows
  const list = all(
    `SELECT ${GROUP_KEY_SQL} AS group_key,
            COALESCE(NULLIF(TRIM(d.position), ''), '未分路') AS position,
            COUNT(*) AS games
     FROM match_details d
     JOIN matches m ON m.match_id = d.match_id
     LEFT JOIN players p ON p.player_id = d.player_id
     ${whereSql}
     GROUP BY group_key, position
     ORDER BY group_key, games DESC, position`,
    whereParams || []
  )
  const map = {}
  for (const it of list) {
    const cur = (map[it.group_key] = map[it.group_key] || [])
    cur.push({ position: it.position, games: it.games })
  }
  rows.forEach((r) => {
    const pool = map[r.group_key] || []
    const total = pool.reduce((s, x) => s + x.games, 0)
    r.positions = pool.slice(0, topN)
    r.pos_count = pool.length
    r.main_position = pool.length ? pool[0].position : null
    r.main_position_games = pool.length ? pool[0].games : 0
    r.main_position_share = total ? Math.round((pool[0].games * 100) / total) : 0
  })
  return rows
}

// 一次性补齐「选手 → 账号列表」，避免在聚合 SQL 里写相关子查询
function attachAccounts(rows) {
  const ids = [...new Set(rows.map((r) => r.person_id).filter((x) => x != null))]
  if (!ids.length) {
    rows.forEach((r) => {
      r.accounts = r.player_id ? [r.player_id] : []
    })
    return rows
  }
  const map = {}
  const list = all(
    `SELECT player_id, display_name, person_id FROM players WHERE person_id IN (${ids.map(() => '?').join(',')}) ORDER BY player_id`,
    ids
  )
  for (const it of list) {
    map[it.person_id] = map[it.person_id] || []
    map[it.person_id].push(displayOf(it.display_name) || it.player_id)
  }
  rows.forEach((r) => {
    r.accounts = r.person_id != null ? map[r.person_id] || [] : r.player_id ? [displayOf(r.display_name) || r.player_id] : []
  })
  return rows
}

/**
 * 优化模型 4.0 的排行榜补充字段：死亡占比、对位经济差、对位伤害差只存在 score_detail，
 * 这里按同一个分组键聚合平均值（缺失样本不计入分母）。
 */
function attachV4Stats(rows, whereSql, whereParams, model = 'optimized') {
  if (!rows.length) return rows
  const suffix = modelSuffix(model)
  const detail = all(
    `SELECT ${GROUP_KEY_SQL} AS group_key, COALESCE(d.detail_${suffix}, d.score_detail) AS score_detail
     FROM match_details d
     JOIN matches m ON m.match_id = d.match_id
     LEFT JOIN players p ON p.player_id = d.player_id
     ${whereSql}`,
    whereParams
  )
  const agg = {}
  for (const r of detail) {
    let d = null
    try {
      d = JSON.parse(r.score_detail)
    } catch (_) {
      continue
    }
    if (!d || !d.dims) continue
    const g = (agg[r.group_key] = agg[r.group_key] || {})
    for (const dim of Object.keys(d.dims)) {
      for (const it of (d.dims[dim] && d.dims[dim].items) || []) {
        if (it.raw == null || !isFinite(Number(it.raw))) continue
        const k = it.key
        g[k] = g[k] || { sum: 0, n: 0 }
        g[k].sum += Number(it.raw)
        g[k].n++
      }
    }
  }
  for (const row of rows) {
    const g = agg[row.group_key] || {}
    const avg = (k) => (g[k] && g[k].n ? round(g[k].sum / g[k].n, 2) : null)
    row.avg_death_share = avg('deathShare')
    row.avg_lane_gold_diff = avg('laneGoldDiff')
    row.avg_lane_damage_diff = avg('laneDamageDiff')
    // 4.0 的参团率与伤害/承伤占比直接从明细取，避免与 3.0 列口径混淆
    row.v4_damage_ratio = avg('damageRatio')
    row.v4_tank_ratio = avg('tankRatio')
    row.v4_participation = avg('participation')
    row.v4_damage_conversion = avg('damageConversion')
    row.v4_kda = avg('kda')
    row.v4_ward_per_min = avg('wardPerMin')
  }
  return rows
}

function ranking({ metric = 'avg_score', order = 'desc', model, ...filters } = {}) {
  const modelId = resolveModel(model)
  const col = METRIC_COLUMNS[metric] || 'avg_score'
  const { sql, params, whereSql, whereParams } = buildGroupQuery({ ...filters, model: modelId })
  const dir = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const rows = all(`SELECT * FROM (${sql}) g ORDER BY ${col} ${dir} NULLS LAST, games DESC`, params)
  // 优化模型 4.0：排行分 = (n×均分 + m×6.5) ÷ (n+m)，出场不足 m 局不参与名次
  if (modelId === 'optimized') {
    const m = 5
    const prior = V4_TARGET
    for (const r of rows) {
      const n = Number(r.games) || 0
      const avg = r.avg_score == null ? prior : Number(r.avg_score)
      r.rank_score = round((n * avg + m * prior) / (n + m), 2)
      r.sample_enough = n >= m
    }
    if (metric === 'avg_score') {
      rows.sort((a, b) => {
        if (a.sample_enough !== b.sample_enough) return a.sample_enough ? -1 : 1
        return dir === 'ASC' ? a.rank_score - b.rank_score : b.rank_score - a.rank_score
      })
    }
  }
  attachAccounts(rows)
  attachChampions(rows, whereSql, whereParams)
  attachPositions(rows, whereSql, whereParams)
  if (modelId === 'optimized') attachV4Stats(rows, whereSql, whereParams, modelId)
  // 4.0 的九项指标是解析明细算出来的，排序在内存里补一次
  const v4Sort = [
    'v4_damage_ratio', 'v4_damage_conversion', 'v4_tank_ratio', 'v4_participation', 'v4_kda',
    'v4_ward_per_min', 'avg_death_share', 'avg_lane_gold_diff', 'avg_lane_damage_diff'
  ]
  if (modelId === 'optimized' && v4Sort.includes(metric)) {
    rows.sort((a, b) => {
      const av = a[metric]
      const bv = b[metric]
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return dir === 'ASC' ? Number(av) - Number(bv) : Number(bv) - Number(av)
    })
  }
  return rows.map((r) => ({
    ...r,
    name: r.person_name || displayOf(r.display_name) || r.account_id || r.player_id
  }))
}

function playerDetail({ personId, playerId, season = 'all', model } = {}) {
  if (!personId && !playerId) throw new Error('缺少选手或账号信息')
  const modelId = resolveModel(model)
  const suffix = modelSuffix(modelId)
  const ms = modelSql(modelId)
  const filters = { season, model: modelId }
  if (personId) filters.person = personId
  else filters.player = playerId

  const { sql, params, whereSql, whereParams } = buildGroupQuery(filters)
  const summary = one(`SELECT * FROM (${sql}) g`, params)
  if (summary) {
    attachAccounts([summary])
    summary.name = summary.person_name || displayOf(summary.display_name) || summary.account_id || summary.player_id
    if (modelId === 'optimized') {
      attachV4Stats([summary], whereSql, whereParams, 'optimized')
      const n = Number(summary.games) || 0
      if (summary.avg_score != null) {
        summary.rank_score = round((n * Number(summary.avg_score) + 5 * V4_TARGET) / (n + 5), 2)
        summary.sample_enough = n >= 5
      }
    }
  }

  // 账号范围：按选手聚合时覆盖其名下所有账号，否则只看单个账号
  const scopeSql = personId ? 'p.person_id = ?' : 'd.player_id = ?'
  const scopeVal = personId || playerId
  const scopeParams = (extra) => (extra ? [scopeVal, extra] : [scopeVal])
  const baseFrom = `FROM match_details d
    JOIN matches m ON m.match_id = d.match_id
    LEFT JOIN players p ON p.player_id = d.player_id`
  const seasonCond = season && season !== 'all' ? 'AND m.season = ?' : ''
  const seasonVal = season && season !== 'all' ? season : null

  const champSql = `
    SELECT d.champion_name,
      COUNT(*) games,
      SUM(d.is_win) wins,
      ROUND(SUM(d.is_win) * 100.0 / COUNT(*), 1) win_rate,
      ROUND(AVG(d.kda_factor), 2) avg_kda,
      ROUND(AVG(d.kills), 1) avg_kills,
      ROUND(AVG(d.deaths), 1) avg_deaths,
      ROUND(AVG(d.assists), 1) avg_assists,
      ROUND(AVG(d.damage), 0) avg_damage,
      ROUND(AVG(${ms.score}), 1) avg_score,
      ROUND(AVG(d.damage_ratio), 1) avg_damage_ratio
    ${baseFrom}
    WHERE ${scopeSql} ${seasonCond}
    GROUP BY d.champion_name
    ORDER BY games DESC, win_rate DESC
  `
  const positionSql = `
    SELECT COALESCE(d.position, '未分配') AS position,
      COUNT(*) games,
      SUM(d.is_win) wins,
      ROUND(SUM(d.is_win) * 100.0 / COUNT(*), 1) win_rate,
      ROUND(AVG(${ms.score}), 1) avg_score
    ${baseFrom}
    WHERE ${scopeSql} ${seasonCond}
    GROUP BY d.position ORDER BY games DESC
  `
  // 位置 → 常用英雄（带个人胜率），用于位置擅长度右侧的英雄条
  const posChampSql = `
    SELECT COALESCE(d.position, '未分配') AS position, d.champion_name AS champion,
      COUNT(*) games, SUM(d.is_win) wins
    ${baseFrom}
    WHERE ${scopeSql} ${seasonCond} AND d.champion_name IS NOT NULL AND d.champion_name <> ''
    GROUP BY COALESCE(d.position, '未分配'), d.champion_name
    ORDER BY games DESC, wins DESC, d.champion_name
  `
  const historySql = `
    SELECT d.detail_id, d.match_id, d.player_id, d.champion_name, d.position,
      d.is_win, d.is_mvp, d.kills, d.deaths, d.assists, d.damage, d.damage_taken,
      d.team_participation, d.ward_placed, d.damage_ratio, d.tank_ratio,
      d.damage_conversion, d.tank_conversion, d.kda_factor,
      m.match_time, m.duration, m.season,
      ${ms.score} AS model_score, ${ms.rank} AS model_rank,
      COALESCE(d.detail_${suffix}, d.score_detail) AS model_detail
    ${baseFrom}
    WHERE ${scopeSql} ${seasonCond}
    ORDER BY m.match_time DESC, m.match_id DESC LIMIT 200
  `
  // 名下账号明细
  const accounts = personId
    ? all(
        `SELECT p.player_id, p.display_name, p.tag,
           COUNT(d.detail_id) games, SUM(d.is_win) wins,
           ROUND(SUM(d.is_win) * 100.0 / NULLIF(COUNT(d.detail_id), 0), 1) win_rate,
           ROUND(AVG(${ms.score}), 1) avg_score
         FROM players p LEFT JOIN match_details d ON d.player_id = p.player_id
         WHERE p.person_id = ?
         GROUP BY p.player_id ORDER BY games DESC`,
        [personId]
      ).map((a) => ({ ...a, display_name: displayOf(a.display_name) || a.player_id }))
    : []

  // 逐条解析当前模型的 score_detail：拿维度均分、九项原始值、英雄级九项
  const detailRows = all(
    `SELECT d.champion_name, COALESCE(d.detail_${suffix}, d.score_detail) AS model_detail
     ${baseFrom} WHERE ${scopeSql} ${seasonCond}`,
    scopeParams(seasonVal)
  )
  const dimAgg = {}
  const metricAgg = {}
  const champV4 = {}
  const KEY_DIGITS = {
    damageRatio: 1, tankRatio: 1, participation: 1, deathShare: 1, damageConversion: 2,
    kda: 2, wardPerMin: 2, laneGoldDiff: 1, laneDamageDiff: 1
  }
  for (const r of detailRows) {
    let d = null
    try {
      d = JSON.parse(r.model_detail)
    } catch (_) {
      continue
    }
    if (!d || !d.dims) continue
    for (const [key, dim] of Object.entries(d.dims)) {
      if (dim.score == null || !isFinite(dim.score)) continue
      const a = (dimAgg[key] = dimAgg[key] || { key, label: dim.label, weight: dim.weight, sum: 0, n: 0 })
      a.sum += Number(dim.score)
      a.n++
    }
    for (const dim of Object.values(d.dims)) {
      for (const it of dim.items || []) {
        if (it.raw == null || !isFinite(Number(it.raw))) continue
        const a = (metricAgg[it.key] = metricAgg[it.key] || { key: it.key, label: it.label, sum: 0, n: 0 })
        a.sum += Number(it.raw)
        a.n++
        if (r.champion_name) {
          const c = (champV4[r.champion_name] = champV4[r.champion_name] || {})
          const b = (c[it.key] = c[it.key] || { sum: 0, n: 0 })
          b.sum += Number(it.raw)
          b.n++
        }
      }
    }
  }
  const dimensions = Object.values(dimAgg).map((a) => ({
    key: a.key,
    label: a.label,
    weight: a.weight,
    score: round(a.sum / a.n, 2),
    samples: a.n
  }))
  const v4Metrics = Object.values(metricAgg).map((a) => ({
    key: a.key,
    label: V4_METRIC_LABELS[a.key] || a.label,
    value: round(a.sum / a.n, KEY_DIGITS[a.key] != null ? KEY_DIGITS[a.key] : 2),
    samples: a.n
  }))

  const champions = all(champSql, scopeParams(seasonVal)).map((c) => {
    const v = champV4[c.champion_name || ''] || {}
    const pick = (k) => (v[k] && v[k].n ? round(v[k].sum / v[k].n, KEY_DIGITS[k] != null ? KEY_DIGITS[k] : 2) : null)
    return {
      ...c,
      v4_damage_ratio: pick('damageRatio'),
      v4_tank_ratio: pick('tankRatio'),
      v4_participation: pick('participation'),
      v4_kda: pick('kda'),
      v4_death_share: pick('deathShare'),
      v4_ward_per_min: pick('wardPerMin')
    }
  })

  const posChampMap = {}
  for (const it of all(posChampSql, scopeParams(seasonVal))) {
    const arr = (posChampMap[it.position] = posChampMap[it.position] || [])
    arr.push({
      champion: it.champion,
      games: it.games,
      wins: it.wins,
      win_rate: it.games ? round((it.wins * 100) / it.games, 1) : 0
    })
  }
  const positions = all(positionSql, scopeParams(seasonVal)).map((p) => ({
    ...p,
    champions: (posChampMap[p.position] || []).slice(0, 3)
  }))

  const history = all(historySql, scopeParams(seasonVal)).map((h) => {
    let d = null
    try {
      d = JSON.parse(h.model_detail)
    } catch (_) {
      d = null
    }
    const v4 = {}
    if (d && d.dims) {
      for (const dim of Object.values(d.dims)) {
        for (const it of dim.items || []) v4[it.key] = it.raw
      }
    }
    const out = { ...h, v4 }
    delete out.model_detail
    if (out.model_score != null) out.comprehensive_score = out.model_score
    if (out.model_rank != null) out.match_rank = out.model_rank
    delete out.model_score
    delete out.model_rank
    return out
  })

  // 4.0 页面的分档线：取该选手主位置在当前标定表里的 S/A/B/C 四条线
  let v4Thresholds = null
  if (modelId === 'optimized') {
    const settings = getSettings()
    const calib = settings.scoring_calib_optimized || null
    const mainPos = positions.length ? positions[0].position : '未分路'
    v4Thresholds = {}
    for (const key of V4_METRIC_KEYS) v4Thresholds[key] = v4ThresholdsOf(key, mainPos, calib)
    v4Thresholds.__position = mainPos
  }

  return {
    model: modelId,
    player: (() => {
      if (personId) {
        const per = one('SELECT * FROM persons WHERE person_id = ?', [personId])
        return per
          ? { person_id: per.person_id, person_name: per.person_name, display_name: per.person_name, note: per.note }
          : null
      }
      const p = one('SELECT * FROM players WHERE player_id = ?', [playerId])
      return p ? { ...p, display_name: displayOf(p.display_name) || p.player_id } : p
    })(),
    accounts,
    summary,
    dimensions,
    v4_metrics: v4Metrics,
    v4_thresholds: v4Thresholds,
    champions,
    positions,
    history
  }
}

function overview() {
  const m = one('SELECT COUNT(*) c, MIN(match_time) first, MAX(match_time) last FROM matches')
  const p = one('SELECT COUNT(*) c FROM players')
  const d = one('SELECT COUNT(*) c FROM match_details')
  const mvps = one('SELECT player_id, COUNT(*) c FROM match_details WHERE is_mvp = 1 GROUP BY player_id ORDER BY c DESC LIMIT 5')
  const topMvp = all('SELECT player_id, COUNT(*) c FROM match_details WHERE is_mvp = 1 GROUP BY player_id ORDER BY c DESC LIMIT 5')
  const champions = one('SELECT COUNT(DISTINCT champion_name) c FROM match_details WHERE champion_name IS NOT NULL')
  return { matches: m, players: p, details: d, topMvp, champions, latestMvp: mvps }
}

function listPlayers() {
  const rows = all(
    `SELECT
       CASE WHEN p.person_id IS NULL THEN 'A:' || p.player_id ELSE 'P:' || p.person_id END AS group_key,
       MAX(p.person_id) AS person_id,
       MAX(pr.person_name) AS person_name,
       MAX(p.display_name) AS display_name,
       MAX(p.player_id) AS player_id,
       COUNT(d.detail_id) games,
       SUM(d.is_win) wins
     FROM players p
     LEFT JOIN persons pr ON pr.person_id = p.person_id
     LEFT JOIN match_details d ON d.player_id = p.player_id
     GROUP BY group_key ORDER BY games DESC`
  )
  attachAccounts(rows)
  return rows.map((p) => ({
    ...p,
    name: p.person_name || displayOf(p.display_name) || p.player_id,
    display_name: p.person_name || displayOf(p.display_name) || p.player_id
  }))
}

// ---------------- 选手（人）与账号绑定 ----------------
function listAccounts() {
  return all(
    `SELECT p.player_id, p.display_name, p.tag, p.person_id, pr.person_name,
       COUNT(d.detail_id) games, SUM(d.is_win) wins,
       ROUND(SUM(d.is_win) * 100.0 / NULLIF(COUNT(d.detail_id), 0), 1) win_rate,
       ROUND(AVG(d.comprehensive_score), 1) avg_score
     FROM players p
     LEFT JOIN persons pr ON pr.person_id = p.person_id
     LEFT JOIN match_details d ON d.player_id = p.player_id
     GROUP BY p.player_id
     ORDER BY p.person_id IS NULL DESC, games DESC`
  ).map((a) => ({ ...a, display_name: displayOf(a.display_name) || a.player_id }))
}

function listPersons() {
  const rows = all('SELECT * FROM persons ORDER BY person_id')
  for (const r of rows) {
    r.accounts = all('SELECT player_id, display_name FROM players WHERE person_id = ? ORDER BY player_id', [
      r.person_id
    ]).map((a) => ({ ...a, display_name: displayOf(a.display_name) || a.player_id }))
    r.account_count = r.accounts.length
    const st = one(
      `SELECT COUNT(d.detail_id) games, SUM(d.is_win) wins, ROUND(AVG(d.comprehensive_score), 1) avg_score
       FROM match_details d JOIN players p ON p.player_id = d.player_id WHERE p.person_id = ?`,
      [r.person_id]
    )
    r.games = st?.games || 0
    r.wins = st?.wins || 0
    r.avg_score = st?.avg_score ?? null
    r.win_rate = r.games ? Math.round(((r.wins || 0) * 1000) / r.games) / 10 : null
  }
  return rows
}

function createPerson({ name, note } = {}) {
  const n = String(name || '').trim()
  if (!n) throw new Error('选手名称不能为空')
  const exist = one('SELECT * FROM persons WHERE person_name = ?', [n])
  if (exist) return { ok: true, person: exist, existed: true }
  run('INSERT INTO persons (person_name, note, create_time) VALUES (?,?,?)', [n, note || '', nowStr()])
  save()
  return { ok: true, person: one('SELECT * FROM persons WHERE person_id = ?', [lastId()]) }
}

function renamePerson({ personId, name } = {}) {
  const n = String(name || '').trim()
  if (!personId) throw new Error('缺少选手')
  if (!n) throw new Error('选手名称不能为空')
  const dup = one('SELECT * FROM persons WHERE person_name = ? AND person_id <> ?', [n, personId])
  if (dup) throw new Error('该选手名称已被使用')
  run('UPDATE persons SET person_name = ? WHERE person_id = ?', [n, personId])
  save()
  return { ok: true }
}

function deletePerson({ personId } = {}) {
  if (!personId) throw new Error('缺少选手')
  run('UPDATE players SET person_id = NULL WHERE person_id = ?', [personId])
  run('DELETE FROM persons WHERE person_id = ?', [personId])
  save()
  return { ok: true }
}

function bindAccounts({ personId, playerIds, personName } = {}) {
  let pid = personId
  if (!pid && personName) {
    const r = createPerson({ name: personName })
    pid = r.person.person_id
  }
  if (!pid) throw new Error('缺少选手')
  const person = one('SELECT * FROM persons WHERE person_id = ?', [pid])
  if (!person) throw new Error('选手不存在')
  const ids = (playerIds || []).filter(Boolean)
  if (!ids.length) return { ok: true, bound: 0 }
  run(`UPDATE players SET person_id = ? WHERE player_id IN (${ids.map(() => '?').join(',')})`, [pid, ...ids])
  save()
  return { ok: true, bound: ids.length, person }
}

function unbindAccounts({ playerIds } = {}) {
  const ids = (playerIds || []).filter(Boolean)
  if (!ids.length) return { ok: true, unbound: 0 }
  run(`UPDATE players SET person_id = NULL WHERE player_id IN (${ids.map(() => '?').join(',')})`, ids)
  save()
  return { ok: true, unbound: ids.length }
}

// 录入时按名字自动建选手并绑定（同名视为同一人）
function ensurePersonByName(name) {
  const n = String(name || '').trim()
  if (!n) return null
  let per = one('SELECT * FROM persons WHERE person_name = ?', [n])
  if (!per) {
    run('INSERT INTO persons (person_name, note, create_time) VALUES (?,?,?)', [n, '', nowStr()])
    per = one('SELECT * FROM persons WHERE person_name = ?', [n])
  }
  return per ? per.person_id : null
}

// 选手常用英雄（用于录入页智能推荐）
function championSuggestions() {
  const rows = all(
    `SELECT d.player_id, d.champion_name, COUNT(*) c
     FROM match_details d
     WHERE d.champion_name IS NOT NULL AND d.champion_name <> ''
     GROUP BY d.player_id, d.champion_name
     ORDER BY d.player_id, c DESC`
  )
  const map = {}
  for (const r of rows) {
    if (!map[r.player_id]) map[r.player_id] = []
    map[r.player_id].push({ champion_name: r.champion_name, games: r.c })
  }
  return map
}

function listSeasons() {
  return all('SELECT * FROM seasons ORDER BY season_id')
}

function addSeason(name) {
  const n = String(name || '').trim()
  if (!n) throw new Error('赛季名称不能为空')
  run('INSERT OR IGNORE INTO seasons (name, create_time) VALUES (?, ?)', [n, nowStr()])
  save()
  return { ok: true }
}

// 只改一局的赛季（对局列表里直接编辑用），不动其他字段、不触发重算
function updateMatchSeason({ matchId, season } = {}) {
  const id = Number(matchId)
  if (!id) throw new Error('缺少对局 ID')
  const existed = one('SELECT match_id FROM matches WHERE match_id = ?', [id])
  if (!existed) throw new Error('对局不存在')
  const n = String(season || '').trim() || 'default'
  // 新赛季名自动登记到赛季表，筛选下拉里立刻能选到
  run('INSERT OR IGNORE INTO seasons (name, create_time) VALUES (?, ?)', [n, nowStr()])
  run('UPDATE matches SET season = ? WHERE match_id = ?', [n, id])
  save()
  return { ok: true, match_id: id, season: n }
}

function deleteSeason(name) {
  const n = String(name || '').trim()
  if (!n) throw new Error('赛季名称不能为空')
  const used = one('SELECT COUNT(*) c FROM matches WHERE season = ?', [n])
  const moved = used ? used.c : 0
  // 删掉的赛季里还有对局：挪到一个仍然存在的赛季；一个都不剩就自动建「未分季」兜底
  let target = n
  if (moved > 0) {
    const rest = all('SELECT name FROM seasons WHERE name <> ? ORDER BY season_id', [n])
    target = rest.length ? rest[0].name : '未分季'
    if (!rest.length) run('INSERT OR IGNORE INTO seasons (name, create_time) VALUES (?, ?)', [target, nowStr()])
    run('UPDATE matches SET season = ? WHERE season = ?', [target, n])
  }
  run('DELETE FROM seasons WHERE name = ?', [n])
  save()
  return { ok: true, moved, target }
}

function getSettings() {
  const rows = all('SELECT * FROM settings')
  const out = {}
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value)
    } catch (_) {
      out[r.key] = r.value
    }
  }
  // 排行榜默认最少场次（管理员可在数据管理页调整），没设置过就用 6
  if (out.ranking_min_games == null) out.ranking_min_games = 6
  return out
}

function saveSettings(patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    const val = typeof v === 'string' ? v : JSON.stringify(v)
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, val])
  }
  save()
  return getSettings()
}

// 录入页预览进阶指标（不落库）
// 全量对局明细（导出用）
function exportDetails({ season = 'all' } = {}) {
  const cond = season && season !== 'all' ? 'WHERE m.season = ?' : ''
  const params = season && season !== 'all' ? [season] : []
  return all(
    `SELECT m.match_id, m.match_time, m.duration, m.season, m.team_red_kills, m.team_blue_kills,
            COALESCE(pr.person_name, '') AS person_name,
            d.player_id, d.champion_name, d.position, d.is_win, d.is_mvp, d.kills, d.deaths, d.assists,
            d.gold, d.damage, d.damage_taken, d.team_participation, d.ward_placed, d.score,
            d.damage_ratio, d.tank_ratio, d.damage_conversion, d.tank_conversion, d.kda_factor,
            d.gold_ratio, d.economy_rate, d.damage_per_min, d.gold_per_min, d.damage_tank_ratio,
            d.ward_per_min, d.vision_gold, d.kill_participation, d.death_cost, d.assist_ratio, d.tags,
            d.comprehensive_score, d.match_rank
     FROM match_details d
     JOIN matches m ON m.match_id = d.match_id
     LEFT JOIN players p ON p.player_id = d.player_id
     LEFT JOIN persons pr ON pr.person_id = p.person_id
     ${cond}
     ORDER BY m.match_time DESC, m.match_id DESC, d.is_win ASC, d.match_rank ASC`,
    params
  )
}

function previewMetrics({ players, duration } = {}) {
  const settings = getSettings()
  return computeMatchMetrics((players || []).map((p) => ({ ...p })), settings.weights || {}, {
    duration,
    calibK: POS_K
  })
}

// 把一条明细算出来的派生指标/评分写回（只更新既有行）
// modelId 决定写哪套模型列；legacy=true 时同时刷新旧版公共列（供搜索/概览/兼容用）
function writeDetailScores(detailId, p, modelId = currentModelId(), legacy = false) {
  const suffix = modelSuffix(modelId)
  run(
    `UPDATE match_details SET score_${suffix}=?, rank_${suffix}=?, detail_${suffix}=?, tags_${suffix}=?
     WHERE detail_id=?`,
    [
      p.comprehensive_score ?? null,
      p.match_rank ?? null,
      JSON.stringify(p.score_detail || {}),
      JSON.stringify(p.tags || []),
      detailId
    ]
  )
  if (!legacy) return
  run(
    `UPDATE match_details SET damage_ratio=?, tank_ratio=?, damage_conversion=?, tank_conversion=?,
     kda_factor=?, comprehensive_score=?, match_rank=?, score_detail=?,
     gold_ratio=?, damage_per_min=?, gold_per_min=?, damage_tank_ratio=?, economy_rate=?,
     kill_participation=?, death_cost=?, ward_per_min=?, vision_gold=?, assist_ratio=?, tags=?
     WHERE detail_id=?`,
    [
      p.damage_ratio ?? null,
      p.tank_ratio ?? null,
      p.damage_conversion ?? null,
      p.tank_conversion ?? null,
      p.kda_factor ?? null,
      p.comprehensive_score ?? null,
      p.match_rank ?? null,
      JSON.stringify(p.score_detail || {}),
      p.gold_ratio ?? null,
      p.damage_per_min ?? null,
      p.gold_per_min ?? null,
      p.damage_tank_ratio ?? null,
      p.economy_rate ?? null,
      p.kill_participation ?? null,
      p.death_cost ?? null,
      p.ward_per_min ?? null,
      p.vision_gold ?? null,
      p.assist_ratio ?? null,
      JSON.stringify(p.tags || []),
      detailId
    ]
  )
}

/**
 * 全库重算一遍
 * @param {Object|null} kMap 位置校准系数（null = 不校准）
 * @param {Object|null} weights 权重配置（默认取 settings）
 * @param {Boolean} collect 是否统计各位置均分
 * @param {Object} opts { dual: 是否顺带重算另一套模型（默认 true） }
 */
function recalcPass(kMap, weights, collect, opts = {}) {
  const dual = opts.dual !== false
  const settings = getSettings()
  const cfg = weights || settings.weights || {}
  const modelId = currentModelId()
  const matches = all('SELECT match_id, duration FROM matches')
  const agg = {}
  let touched = 0
  for (const { match_id, duration } of matches) {
    const details = all('SELECT * FROM match_details WHERE match_id = ?', [match_id])
    if (!details.length) continue
    const players = details.map((d) => ({
      team: d.is_win ? 'blue' : 'red',
      is_win: d.is_win,
      position: d.position,
      champion_name: d.champion_name,
      damage: d.damage,
      damage_taken: d.damage_taken,
      gold: d.gold,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      participation: d.team_participation,
      ward: d.ward_placed
    }))
    computeMatchMetrics(players, cfg, { duration, calibK: kMap })
    details.forEach((d, i) => {
      const p = players[i]
      writeDetailScores(d.detail_id, p, modelId, true)
      if (collect) {
        const pos = p.position || '未分路'
        if (p.comprehensive_score != null) {
          agg[pos] = agg[pos] || { sum: 0, sq: 0, n: 0 }
          agg[pos].sum += p.comprehensive_score
          agg[pos].sq += p.comprehensive_score * p.comprehensive_score
          agg[pos].n++
        }
      }
    })
    touched++
  }
  if (dual) recalcModelColumns(modelId === 'optimized' ? 'default' : 'optimized')
  save()
  return { matches: touched, agg }
}

// 运行时快照：标定可能还没落库（标定过程中），重算另一套模型后必须原样恢复
function runtimeSnapshot() {
  return {
    model: currentModelId(),
    posK: POS_K,
    posKeep: CURRENT_POS_KEEP,
    winDelta: getWinMod().delta,
    calib3: getCalibration(),
    calib4: getV4Calibration()
  }
}

function restoreRuntime(snap) {
  if (!snap) return
  setModel(snap.model)
  setCalibration(snap.calib3 || null)
  setV4Calibration(snap.calib4 || null)
  POS_K = snap.posK
  CURRENT_POS_KEEP = snap.posKeep
  setWinMod(snap.winDelta)
}

/** 只重算某一套模型的列（不动旧版公共列、不动另一套模型） */
function recalcModelColumns(modelId) {
  const id = modelId === 'optimized' ? 'optimized' : 'default'
  const snap = runtimeSnapshot()
  const rt = activateModelRuntime(id)
  const matches = all('SELECT match_id, duration FROM matches')
  let touched = 0
  for (const { match_id, duration } of matches) {
    const details = all('SELECT * FROM match_details WHERE match_id = ?', [match_id])
    if (!details.length) continue
    const players = details.map((d) => ({
      team: d.is_win ? 'blue' : 'red',
      is_win: d.is_win,
      position: d.position,
      champion_name: d.champion_name,
      damage: d.damage,
      damage_taken: d.damage_taken,
      gold: d.gold,
      kills: d.kills,
      deaths: d.deaths,
      assists: d.assists,
      participation: d.team_participation,
      ward: d.ward_placed
    }))
    computeMatchMetrics(players, rt.weights || {}, { duration, calibK: POS_K })
    details.forEach((d, i) => writeDetailScores(d.detail_id, players[i], id, false))
    touched++
  }
  restoreRuntime(snap)
  return touched
}


function recalcAll() {
  const r = recalcPass(POS_K, null, false)
  return { ok: true, matches: r.matches }
}

/**
 * 位置公平校准（三遍）：
 * 1. 按文档阈值先算一遍 → 派生指标落库
 * 2. 用全库同位置分布生成阈值表（默认 affine 温和标定）→ 重算 → 得到各位置均分/标准差
 * 3. 按位置标准化并落库
 * @param {Object} opts { target, method:'affine'|'quantile', strength:0~1, sd }
 */
/** 从已落库的 score_detail 里取 9 项指标的原始值（供 v4 标定用） */
function readV4Rows() {
  const rows = all('SELECT position, score_detail FROM match_details WHERE score_detail IS NOT NULL')
  const out = []
  for (const r of rows) {
    let d = null
    try {
      d = JSON.parse(r.score_detail)
    } catch (_) {
      continue
    }
    if (!d || !d.dims) continue
    const o = { position: r.position || '未分路' }
    for (const dim of Object.keys(d.dims)) {
      for (const it of (d.dims[dim] && d.dims[dim].items) || []) o[it.key] = it.raw
    }
    out.push(o)
  }
  return out
}

/** 标定自检：每个位置每项指标的 S 档（≥9）/ D 档（≤3）占比 */
function v4SelfCheck() {
  const rows = all('SELECT position, score_detail FROM match_details WHERE score_detail IS NOT NULL')
  const agg = {}
  for (const r of rows) {
    let d = null
    try {
      d = JSON.parse(r.score_detail)
    } catch (_) {
      continue
    }
    if (!d || !d.dims) continue
    const pos = r.position || '未分路'
    for (const dim of Object.keys(d.dims)) {
      for (const it of (d.dims[dim] && d.dims[dim].items) || []) {
        if (it.score == null) continue
        agg[pos] = agg[pos] || {}
        const a = (agg[pos][it.key] = agg[pos][it.key] || { n: 0, s: 0, d: 0 })
        a.n++
        if (it.score >= 9) a.s++
        if (it.score <= 3) a.d++
      }
    }
  }
  const out = {}
  for (const pos of Object.keys(agg)) {
    out[pos] = {}
    for (const key of Object.keys(agg[pos])) {
      const a = agg[pos][key]
      out[pos][key] = {
        n: a.n,
        sPct: round((a.s / a.n) * 100, 1),
        dPct: round((a.d / a.n) * 100, 1),
        warn: a.s / a.n > 0.35 || a.d / a.n > 0.35
      }
    }
  }
  return out
}

/**
 * 优化模型 4.0 标定（三遍）
 * 1) 默认线跑一遍，把 9 项派生指标写进 score_detail
 * 2) 分位点 P82/P60/P40/P18 + n÷(n+20) 混合生成阈值表，带新阈值重算，统计各位置均值/标准差
 * 3) 求 k(pos)，再算一遍落库
 */
function recalibrateV4({ winMod = 0.04 } = {}) {
  const settings = getSettings()
  const cfg = settings.weights || DEFAULT_TEMPLATES
  const winDelta = clampNum(winMod == null ? 0.04 : winMod, 0, 0.15)
  setWinMod(winDelta)
  saveSettings({ scoring_tuning: { posKeep: 0, winMod: winDelta } })
  CURRENT_POS_KEEP = 0

  // 1) 默认线跑一遍
  setV4Calibration(null)
  setCalibration(null)
  recalcPass(null, cfg, false)

  // 2) 生成阈值表（分位 + 混合）
  const rows = readV4Rows()
  const calib = buildV4Calibration(rows)
  calib.built_at = nowStr()
  calib.model = 'optimized'
  setV4Calibration(calib)
  saveSettings({ scoring_calib_optimized: calib })

  // 3) 不带位置系数重算，统计各位置均值/标准差
  const pass2 = recalcPass(null, cfg, true)
  const k = {}
  const means = {}
  const sds = {}
  const samples = {}
  for (const [pos, v] of Object.entries(pass2.agg)) {
    samples[pos] = v.n
    const mean = v.n > 0 ? v.sum / v.n : 0
    const variance = v.n > 1 ? Math.max(v.sq / v.n - mean * mean, 0) : 0
    const sd = Math.sqrt(variance)
    means[pos] = round(mean, 3)
    sds[pos] = round(sd, 3)
    k[pos] = v.n >= 10 && sd > 0.05 ? round(clampNum(V4_TARGET_SD / sd, V4_K_MIN, V4_K_MAX), 4) : 1
  }
  const detailCount = one('SELECT COUNT(*) AS c FROM match_details')
  const targetByPos = {}
  for (const pos of Object.keys(means)) targetByPos[pos] = V4_TARGET
  const posCalib = {
    target: V4_TARGET,
    targetByPos,
    pos_keep: 0,
    win_delta: winDelta,
    model: 'optimized',
    version: V4_VERSION,
    target_sd: V4_TARGET_SD,
    method: 'quantile-blend',
    k,
    mean: means,
    sd: sds,
    samples,
    detail_count: detailCount ? detailCount.c : 0,
    built_at: nowStr()
  }
  saveSettings({ pos_calib_optimized: posCalib })
  POS_K = posCalib

  // 4) 带系数再算一遍落库
  const pass3 = recalcPass(POS_K, cfg, false)

  // 5) 自检表
  const selfcheck = v4SelfCheck()
  const calib2 = { ...calib, selfcheck }
  saveSettings({ scoring_calib_optimized: calib2 })
  setV4Calibration(calib2)

  return {
    ok: true,
    model: 'optimized',
    version: V4_VERSION,
    matches: pass3.matches,
    target: V4_TARGET,
    targetSd: V4_TARGET_SD,
    winDelta,
    k,
    mean: means,
    sd: sds,
    samples,
    selfcheck
  }
}

function recalibrate({
  target = CALIB_TARGET,
  method = CALIB_METHOD,
  strength = CALIB_STRENGTH,
  targetSd = CALIB_TARGET_SD,
  shrink = CALIB_SHRINK,
  posKeep = CURRENT_POS_KEEP,
  winMod = null
} = {}) {
  if (currentModelId() === 'optimized') return recalibrateV4({ winMod: winMod == null ? 0.04 : winMod })
  const settings = getSettings()
  const cfg = settings.weights || DEFAULT_TEMPLATES
  // 胜负系数幅度：本次调用带了就用新的，否则沿用已保存的
  const savedTuning = settings.scoring_tuning || {}
  const winDelta = winMod != null ? clampNum(winMod, 0, 0.3) : savedTuning.winMod != null ? clampNum(savedTuning.winMod, 0, 0.3) : WIN_DELTA
  setWinMod(winDelta)
  saveSettings({ scoring_tuning: { posKeep: clampNum(posKeep, 0, 1), winMod: winDelta } })

  // 1) 清掉旧标定，先按文档阈值跑一遍，把派生指标写进库
  setCalibration(null)
  recalcPass(null, cfg, false)

  // 2) 取全库明细生成阈值表
  const rows = all(
    `SELECT position, damage_ratio, damage_per_min, damage_conversion, tank_ratio, tank_conversion,
            damage_tank_ratio, gold_per_min, gold_ratio, economy_rate, kda_factor,
            team_participation AS participation, kill_participation, assist_ratio, death_cost, ward_per_min
     FROM match_details`
  )
  const calib = buildCalibration(rows, { method, shrink })
  calib.built_at = nowStr()
  setCalibration(calib)
  saveSettings({ scoring_calib: calib })

  // 3) 不带位置系数重算，统计各位置均分与标准差
  const pass2 = recalcPass(null, cfg, true)

  // 4) 位置标准化参数
  const k = {}
  const means = {}
  const sds = {}
  const samples = {}
  for (const [pos, v] of Object.entries(pass2.agg)) {
    samples[pos] = v.n
    const mean = v.n > 0 ? v.sum / v.n : 0
    const variance = v.n > 1 ? Math.max(v.sq / v.n - mean * mean, 0) : 0
    const sd = Math.sqrt(variance)
    means[pos] = round(mean, 3)
    sds[pos] = round(sd, 3)
    k[pos] = v.n >= 10 && sd > 0.05 ? round(clamp(targetSd / sd, CALIB_K_MIN, CALIB_K_MAX), 4) : 1
  }
  const detailCount = one('SELECT COUNT(*) AS c FROM match_details')
  // 每个位置自己的目标分：把旧版的位置差距保留一部分（POS_KEEP），不强行拉成一条直线
  const anchor = CALIB_POS_ANCHOR
  const anchorVals = Object.values(anchor)
  const anchorMid = anchorVals.reduce((s, v) => s + v, 0) / anchorVals.length
  const targetByPos = {}
  // 允许的浮动范围随 posKeep 放大：保留 100% 时能还原完整的旧版 1.9 分差距
  const spread = Math.max(0.6, 1.05 * clampNum(posKeep, 0, 1))
  for (const pos of Object.keys(means)) {
    const gap = anchorVals.length && anchor[pos] ? anchor[pos] - anchorMid : 0
    targetByPos[pos] = round(clamp(target + posKeep * gap, target - spread, target + spread), 2)
  }
  const posCalib = {
    target,
    targetByPos,
    pos_keep: posKeep,
    win_delta: winDelta,
    model: currentModelId(),
    target_sd: targetSd,
    method,
    strength,
    shrink,
    k,
    mean: means,
    sd: sds,
    samples,
    detail_count: detailCount ? detailCount.c : 0,
    built_at: nowStr()
  }
  saveSettings({ pos_calib: posCalib })
  POS_K = posCalib

  // 5) 带系数再算一遍落库
  const pass3 = recalcPass(POS_K, cfg, false)

  return {
    ok: true,
    matches: pass3.matches,
    target,
    targetByPos,
    method,
    strength,
    means,
    sd: sds,
    k,
    samples: calib.samples,
    calibrated_metrics: Object.keys(calib.metrics).length,
    skipped: calib.skipped
  }
}

// 数据体检：找出识别明显出错的单元格（经济不合常理、伤转率离谱）
function dataAudit() {
  const rows = all(
    `SELECT d.detail_id, d.match_id, m.match_time, m.season, d.champion_name, d.position,
            COALESCE(pr.person_name, p.display_name, d.player_id) AS name,
            d.player_id, d.gold, d.damage, d.damage_taken, d.damage_conversion, d.tank_conversion,
            d.comprehensive_score
     FROM match_details d
     JOIN matches m ON m.match_id = d.match_id
     LEFT JOIN players p ON p.player_id = d.player_id
     LEFT JOIN persons pr ON pr.person_id = p.person_id
     WHERE (d.gold IS NOT NULL AND (d.gold < 2000 OR d.gold > 60000))
        OR (d.damage_conversion IS NOT NULL AND (d.damage_conversion > 6 OR d.damage_conversion < 0.05))
     ORDER BY m.match_time DESC, d.detail_id`
  )
  return rows.map((r) => {
    const issues = []
    if (r.gold != null && r.gold < 2000) issues.push('经济异常偏低')
    if (r.gold != null && r.gold > 60000) issues.push('经济异常偏高')
    if (r.damage_conversion != null && r.damage_conversion > 6) issues.push('伤转率异常偏高')
    if (r.damage_conversion != null && r.damage_conversion < 0.05) issues.push('伤转率异常偏低')
    return { ...r, issues }
  })
}

function dbStats() {
  const s = fs.existsSync(dbFile) ? fs.statSync(dbFile) : null
  // 只返回大小：库文件路径属于服务器内部信息，不通过接口下发给任何角色
  return { size: s ? s.size : 0 }
}

function closeDb() {
  if (db) {
    // 不再在退出时落盘：所有写操作已即时 save()，
    // 这里若用内存副本覆盖文件，会冲掉别的窗口/实例刚写入的数据
    db.close()
    db = null
  }
}

function replaceDbFromBuffer(buffer) {
  if (db) db.close()
  db = new SQL.Database(new Uint8Array(buffer))
  db.run(SCHEMA)
  ensureColumns()
  ensureDefaults()
  save()
  // 换库后旧的分位阈值/位置系数不再适用，按新库重新标定
  try {
    ensureScoringReady()
  } catch (e) {
    console.error('导入备份后重新标定失败:', e.message)
  }
  return { ok: true }
}

function reopen() {
  if (!dbFile || !fs.existsSync(dbFile)) return
  if (db) db.close()
  db = new SQL.Database(new Uint8Array(fs.readFileSync(dbFile)))
  db.run(SCHEMA)
  ensureColumns()
  loadRuntime()
}

/** 评分体系现状（数据管理页展示用） */
/**
 * 切换评分模型：同一个库、同一份基础数据，换一套打分口径后整库重算
 * @param {String} modelId
 */
function setScoringModel(modelId) {
  // 兼容 Electron IPC 直接传字符串、网页端 POST 传对象两种调用方式
  if (modelId && typeof modelId === 'object') {
    modelId = modelId.modelId || modelId.id || modelId.model || modelId.value
  }
  const target = String(modelId || 'default')
  if (!listModels().some((m) => m.id === target)) throw new Error('未知的评分模型: ' + target)
  loadRuntime()
  if (currentModelId() === target) {
    return { model: target, changed: false, matches: 0 }
  }
  saveSettings({ scoring_model: target })
  loadRuntime()
  // 该模型已有标定就直接复用；没有或版本不符才重新标定
  const ready = ensureScoringReady()
  const r = recalcPass(POS_K, null, false)
  return { model: target, changed: true, matches: r.matches, recalibrated: ready.recalibrated }
}

function scoringInfo() {
  const s = getSettings()
  loadRuntime()
  const modelId = currentModelId()
  const keys = calibKeysOf(modelId)
  const calib = s[keys.calib] || null
  const posCalib = s[keys.pos] || null
  const weights = s.weights || DEFAULT_TEMPLATES
  const byPos = all(
    `SELECT COALESCE(position,'未分路') AS position, COUNT(*) AS games,
            ROUND(AVG(comprehensive_score),2) AS avg_score,
            MIN(comprehensive_score) AS min_score, MAX(comprehensive_score) AS max_score
     FROM match_details WHERE comprehensive_score IS NOT NULL
     GROUP BY COALESCE(position,'未分路') ORDER BY games DESC`
  )
  const overall = one(
    `SELECT COUNT(*) AS games, ROUND(AVG(comprehensive_score),2) AS avg_score,
            ROUND(MIN(comprehensive_score),2) AS min_score, ROUND(MAX(comprehensive_score),2) AS max_score
     FROM match_details WHERE comprehensive_score IS NOT NULL`
  )
  return {
    version: modelId === 'optimized' ? V4_VERSION : SCORING_VERSION,
    model: (() => {
      const m = currentModel()
      return { id: m.id, label: m.label, version: m.version, desc: m.desc }
    })(),
    models: listModels(),
    mode: (calib && (calib.method || calib.mode)) || 'doc',
    shrink: calib && calib.shrink != null ? calib.shrink : CALIB_SHRINK,
    target: (posCalib && posCalib.target) || CALIB_TARGET,
    targetByPos: (posCalib && posCalib.targetByPos) || null,
    pos_keep: posCalib && posCalib.pos_keep != null ? posCalib.pos_keep : CURRENT_POS_KEEP,
    win_delta: posCalib && posCalib.win_delta != null ? posCalib.win_delta : getWinMod().delta,
    win_mod: getWinMod(),
    calib_built_at: calib ? calib.built_at : null,
    calib_samples: calib ? calib.samples : null,
    k: (posCalib && posCalib.k) || null,
    mean: (posCalib && posCalib.mean) || null,
    sd: (posCalib && posCalib.sd) || null,
    weights_version: modelId === 'optimized' ? 4 : weights.version,
    calibrated: !!(posCalib && posCalib.k && Object.keys(posCalib.k).length),
    // 优化模型 4.0 专有：标定口径与自检表
    calib_method: calib ? calib.method || null : null,
    calib_pcts: calib ? calib.pcts || null : null,
    selfcheck: calib ? calib.selfcheck || null : null,
    dim_order: modelId === 'optimized' ? V4_DIM_ORDER : null,
    dim_labels: modelId === 'optimized' ? V4_DIM_LABELS : null,
    drift: (() => {
      const cur = one('SELECT COUNT(*) AS c FROM match_details')
      const base = (posCalib && posCalib.detail_count) || 0
      return Math.max((cur ? cur.c : 0) - base, 0)
    })(),
    dim: weights.positions ? weights.positions['上单'].dim : null,
    dims: Object.fromEntries(
      ['上单', '打野', '中单', 'ADC', '辅助'].map((p) => [p, (weights.positions && weights.positions[p] && weights.positions[p].dim) || null])
    ),
    byPos,
    overall
  }
}

module.exports = {
  init,
  save,
  listChampions,
  addChampion,
  updateChampion,
  deleteChampion,
  saveMatch,
  updateMatch,
  saveMatchEdit,
  listMatches,
  getMatch,
  deleteMatch,
  ranking,
  playerDetail,
  overview,
  listPlayers,
  listAccounts,
  listPersons,
  createPerson,
  renamePerson,
  deletePerson,
  bindAccounts,
  unbindAccounts,
  championSuggestions,
  listSeasons,
  addSeason,
  deleteSeason,
  updateMatchSeason,
  getSettings,
  saveSettings,
  recalcAll,
  recalibrate,
  setScoringModel,
  scoringInfo,
  previewMetrics,
  exportDetails,
  dataAudit,
  dbStats,
  closeDb,
  replaceDbFromBuffer,
  reopen
}

