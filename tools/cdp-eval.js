// 在页面上执行一段表达式并打印结果：node tools/cdp-eval.js 9225 "<js>"
const PORT = process.argv[2] || '9225'
let EXPR = process.argv[3] || 'document.title'
if (EXPR.startsWith('@')) EXPR = require('fs').readFileSync(EXPR.slice(1), 'utf8')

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
  const r = await send('Runtime.evaluate', { expression: EXPR, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) {
    console.error('EXCEPTION:', JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text))
  } else {
    console.log(JSON.stringify(r.result?.value, null, 2))
  }
  ws.close()
})()
