// 查看某元素的 DOM 事件监听：node tools/cdp-listeners.js 9225 "<js 返回元素>"
const PORT = process.argv[2] || '9225'
const EXPR = process.argv[3]

;(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const r = await send('Runtime.evaluate', { expression: EXPR, objectGroup: 'x' })
  if (r.exceptionDetails) { console.error('EXCEPTION', r.exceptionDetails.text); process.exit(1) }
  const ls = await send('DOMDebugger.getEventListeners', { objectId: r.result.objectId })
  console.log(JSON.stringify((ls.listeners || []).map((l) => ({ type: l.type, useCapture: l.useCapture, handler: String(l.handler?.description || '').slice(0, 120) })), null, 2))
  ws.close()
})()
