// 通过 CDP 逐页截图：node tools/shot-cdp.js 9223
const fs = require('fs')
const path = require('path')

const PORT = process.argv[2] || '9223'
const OUT = path.join(__dirname, '..', 'shots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page' && t.url.includes('5173'))
  if (!page) throw new Error('no page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m.result)
      pending.delete(m.id)
    }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) =>
    new Promise((r) => {
      const mid = ++id
      pending.set(mid, r)
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }))
      .result?.value

  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true })

  const pages = ['对局录入', '对局列表', '综合排行榜', '选手详情', '数据管理']
  for (let i = 0; i < pages.length; i++) {
    await evaluate(`[...document.querySelectorAll('.nav-item')].find(e=>e.innerText.includes('${pages[i]}'))?.click()`)
    await sleep(1100)
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    const file = path.join(OUT, `page-${i + 1}.png`)
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
    console.log('saved', file)
  }
  ws.close()
}

main().then(() => process.exit(0)).catch((e) => {
  console.error(e)
  process.exit(1)
})
