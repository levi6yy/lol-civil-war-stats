// 点击「保存并重算全部对局」验证
const PORT = process.argv[2] || '9225'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
;(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) =>
    new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'eval error')
    return m.result?.result?.value
  }
  await send('Runtime.enable')
  await sleep(500)
  await ev(`[...document.querySelectorAll('.nav-item, .el-menu-item')].find(e=>e.innerText.includes('数据管理'))?.click()`)
  await sleep(1500)
  console.log('点击:', await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.innerText.includes('保存并重算')); b?.click(); return b?.innerText })()`))
  await sleep(3000)
  console.log('提示:', await ev(`[...document.querySelectorAll('.el-message')].map(e=>e.innerText.trim())`))
  console.log('库内评分:', await ev(`(async () => { const list = await window.api.db('listMatches', { season: 'all', limit: 5 }); const rows = Array.isArray(list) ? list : (list.rows || []); const m = await window.api.db('getMatch', rows[0].match_id); return m.details.map(d => d.player_id + ':' + d.comprehensive_score).join(', ') })()`))
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
