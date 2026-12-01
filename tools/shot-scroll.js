// 滚动到页面底部截图（检查长页面下的表格）：node tools/shot-scroll.js 9223 <scrollTop> <out>
const fs = require('fs')
const path = require('path')
const PORT = process.argv[2] || '9223'
const TOP = Number(process.argv[3] || 600)
const OUT = path.join(__dirname, '..', 'shots', process.argv[4] || 'scrolled.png')

;(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page' && t.url.includes('5173'))
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Runtime.evaluate', { expression: `document.querySelector('.page-body').scrollTop = ${TOP}`, awaitPromise: true })
  await new Promise((r) => setTimeout(r, 700))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'))
  console.log('saved', OUT)
  ws.close()
})()
