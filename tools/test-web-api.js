// 网页版权限自测（两级：游客 / 管理员）
const BASE = process.env.BASE || 'http://127.0.0.1:8080'
let cookie = ''

async function call(pathname, body, method) {
  const res = await fetch(BASE + pathname, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  let j = null
  try {
    j = await res.json()
  } catch (e) {
    j = { raw: true }
  }
  return { status: res.status, j }
}
const ok = (t, r, extra) =>
  console.log((r.j && r.j.ok !== false ? '✓' : '✗'), t.padEnd(28), r.status, extra ?? (r.j && r.j.error) ?? '')

;(async () => {
  console.log('--- 游客 ---')
  let r = await call('/api/auth/me')
  ok('me', r, r.j.role + ' / can_register=' + r.j.can_register)
  r = await call('/api/db/ranking', { metric: 'avg_score', order: 'desc', season: 'all', minGames: 4 })
  ok('ranking', r, r.j.data.length + ' 人 / 第一 ' + r.j.data[0].name + ' ' + r.j.data[0].avg_score)
  r = await call('/api/db/listMatches', { limit: 2 })
  ok('listMatches', r, r.j.data.rows.length + ' 行')
  const pl = await call('/api/db/listPlayers', {})
  const pid = (pl.j.data.rows ? pl.j.data.rows[0] : pl.j.data[0]).player_id
  r = await call('/api/db/playerDetail', { playerId: pid })
  ok('playerDetail', r, r.j.ok ? 'ok' : '')
  r = await call('/api/db/scoringInfo', {})
  ok('scoringInfo', r, r.j.data.model.label)
  r = await call('/api/db/setScoringModel', 'default')
  ok('setScoringModel（游客可）', r)
  r = await call('/api/db/saveMatch', {})
  ok('saveMatch（应 403）', r)
  r = await call('/api/db/deleteMatch', 1)
  ok('deleteMatch（应 403）', r)
  r = await call('/api/db/recalibrate', {})
  ok('recalibrate（应 403）', r)
  r = await call('/api/db/exportDetails', { season: 'all' })
  ok('exportDetails（应 403）', r)

  console.log('\n--- 注册管理员 ---')
  r = await call('/api/auth/register', { username: 'admin', password: 'admin123' })
  ok('register', r, r.j.user && r.j.user.role)
  r = await call('/api/db/saveSettings', {})
  ok('saveSettings（应 200）', r)
  r = await call('/api/admin/users', { username: 'admin2', password: 'admin2345', role: 'admin' })
  ok('新建管理员', r, r.j.user && r.j.user.username)
  r = await call('/api/db/listPersons', {})
  ok('listPersons', r, r.j.data.length + ' 人')

  console.log('\n--- 退出后游客 ---')
  cookie = ''
  r = await call('/api/db/saveSettings', {})
  ok('saveSettings（应 403）', r)
})().catch((e) => {
  console.error('FAIL', e)
  process.exit(1)
})



