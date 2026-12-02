// 权限表：动作 → 最低角色
// guest（游客/普通用户，只读 + 可切换评分模型）
// admin（普通管理员，按赛季管理对局 + 选手绑定）
// super_admin（总管理员，全部功能）
const ROLE_LEVEL = { guest: 0, admin: 1, super_admin: 2 }

// 游客可做：所有只读查询 + 切换评分模型（只是换一套打分口径重算，不改原始记录）
const GUEST_ACTIONS = [
  'overview',
  'dbStats',
  'listMatches',
  'getMatch',
  'ranking',
  'playerDetail',
  'listPlayers',
  'listPersons',
  'listAccounts',
  'listChampions',
  'listSeasons',
  'championSuggestions',
  'scoringInfo',
  'getSettings',
  'setScoringModel'
]

// 普通管理员可做：赛季内对局写操作、创建赛季、选手绑定、导出/体检
// 这些动作里 saveMatch / saveMatchEdit / deleteMatch / updateMatchSeason 还要额外校验赛季白名单
const ADMIN_ACTIONS = [
  'saveMatch',
  'saveMatchEdit',
  'deleteMatch',
  'updateMatchSeason',
  'addSeason',
  'createPerson',
  'renamePerson',
  'deletePerson',
  'bindAccounts',
  'unbindAccounts',
  'previewMetrics',
  'dataAudit',
  'exportDetails'
]

// 总管理员专属：全局设置、评分重算、英雄字典、删除赛季
const SUPER_ACTIONS = [
  'saveSettings',
  'recalibrate',
  'recalcAll',
  'addChampion',
  'updateChampion',
  'deleteChampion',
  'deleteSeason'
]

// 需要按赛季白名单校验的写操作
const SEASON_ACTIONS = ['saveMatch', 'saveMatchEdit', 'deleteMatch', 'updateMatchSeason']

const ACTION_ROLE = {}
for (const a of GUEST_ACTIONS) ACTION_ROLE[a] = 'guest'
for (const a of ADMIN_ACTIONS) ACTION_ROLE[a] = 'admin'
for (const a of SUPER_ACTIONS) ACTION_ROLE[a] = 'super_admin'

function roleOf(user) {
  if (!user) return 'guest'
  if (typeof user === 'string') return user
  return user.role || 'guest'
}

function can(user, action) {
  const need = ACTION_ROLE[action] || 'super_admin' // 未登记的一律按总管理员处理，宁可挡住
  const level = ROLE_LEVEL[roleOf(user)] ?? ROLE_LEVEL.guest
  return level >= (ROLE_LEVEL[need] ?? ROLE_LEVEL.super_admin)
}

function canManageSeason(user, season) {
  const role = roleOf(user)
  if (role === 'super_admin') return true
  if (role !== 'admin') return false
  const name = String(season || '').trim() || 'default'
  return Array.isArray(user?.seasons) && user.seasons.includes(name)
}

function isSeasonAction(action) {
  return SEASON_ACTIONS.includes(action)
}

function known(action) {
  return Object.prototype.hasOwnProperty.call(ACTION_ROLE, action)
}

module.exports = {
  ROLE_LEVEL,
  ACTION_ROLE,
  SEASON_ACTIONS,
  can,
  canManageSeason,
  isSeasonAction,
  known,
  GUEST_ACTIONS,
  ADMIN_ACTIONS,
  SUPER_ACTIONS
}
