// 打开对局详情抽屉并读取表格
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
  await sleep(800)
  await ev(`[...document.querySelectorAll('.nav-item, .el-menu-item')].find(e=>e.innerText.includes('对局列表'))?.click()`)
  await sleep(1800)
  console.log('对局行数:', await ev(`document.querySelectorAll('.el-table__body tr').length`))
  const msg = await ev(`[...document.querySelectorAll('.el-message-box')].map(e=>e.innerText.replace(/\\n/g,' '))`)
  if (msg.length) console.log('存在确认框:', msg)
  await ev(`(() => { const btn=[...document.querySelectorAll('.el-table__body button')].find(x=>x.innerText.trim()==='详情'); btn?.click(); return !!btn })()`)
  await sleep(2000)
  console.log('抽屉存在:', await ev(`!!document.querySelector('.el-drawer')`))
  console.log('详情表头:', await ev(`[...document.querySelectorAll('.el-drawer .el-table__header th')].map(t=>t.innerText.trim()).join('|')`))
  console.log('详情行:', await ev(`[...document.querySelectorAll('.el-drawer .el-table__body tr')].map(r=>r.innerText.replace(/\\n/g,' | '))`))
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })

