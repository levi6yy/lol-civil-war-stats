// 查看当前页面上的弹窗/提示（调试用）：node tools/peek-dom.js 9225
const PORT = process.argv[2] || '9225'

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
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.result?.value
  }
  console.log('弹窗:', await ev(`[...document.querySelectorAll('.el-message-box')].map(e=>e.innerText.replace(/\\n/g,' | '))`))
  console.log('提示:', await ev(`[...document.querySelectorAll('.el-message')].map(e=>e.innerText.trim())`))
  console.log('页面:', await ev(`document.querySelector('.page-title')?.innerText`))
  console.log('对局数:', await ev(`(async () => (await window.api.db('overview')).match_count)()`))
  ws.close()
})()
