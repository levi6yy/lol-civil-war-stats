// 权限表：动作 → 最低角色
// 只有两级：guest（游客 / 普通用户，只读 + 可切换评分模型）与 admin（管理员，全部功能）
const ROLE_LEVEL = { guest: 0, admin: 1 }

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

// 管理员专属：录入、编辑、删除、绑定、权重调参、赛季、英雄字典、重标定、导出、体检
const ADMIN_ACTIONS = [
  'saveMatch',
  'saveMatchEdit',
  'deleteMatch',
  'createPerson',
  'renamePerson',
  'deletePerson',
  'bindAccounts',
  'unbindAccounts',
  'saveSettings',
  'recalibrate',
  'recalcAll',
  'previewMetrics',
  'dataAudit',
  'exportDetails',
  'addChampion',
  'updateChampion',
  'deleteChampion',
  'addSeason',
  'deleteSeason',
  'updateMatchSeason'
]

const ACTION_ROLE = {}
for (const a of GUEST_ACTIONS) ACTION_ROLE[a] = 'guest'
for (const a of ADMIN_ACTIONS) ACTION_ROLE[a] = 'admin'

function can(role, action) {
  const need = ACTION_ROLE[action] || 'admin' // 未登记的一律按管理员处理，宁可挡住
  const level = role === 'admin' ? ROLE_LEVEL.admin : ROLE_LEVEL.guest
  return level >= (ROLE_LEVEL[need] ?? ROLE_LEVEL.admin)
}

function known(action) {
  return Object.prototype.hasOwnProperty.call(ACTION_ROLE, action)
}

module.exports = { ROLE_LEVEL, ACTION_ROLE, can, known, GUEST_ACTIONS, ADMIN_ACTIONS }
