// 截图当前窗口：node tools/shot-page.js 9225 out.png [动作表达式]
const fs = require('fs')
const path = require('path')
const PORT = process.argv[2] || '9225'
const OUT = path.join(__dirname, '..', 'shots', process.argv[3] || 'page.png')
const ACT = process.argv[4] || ''

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
  if (ACT) {
    await send('Runtime.evaluate', { expression: ACT, awaitPromise: true, userGesture: true })
    await sleep(1200)
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'))
  console.log('saved', OUT)
  ws.close()
})()
