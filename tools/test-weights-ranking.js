// 数据管理权重页 + 排行榜新指标 校验
const PORT = process.argv[2] || '9225'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
;(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  const errors = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception')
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
  await sleep(600)

  await ev(`[...document.querySelectorAll('.nav-item, .el-menu-item')].find(e=>e.innerText.includes('数据管理'))?.click()`)
  await sleep(1800)
  console.log('页签:', await ev(`[...document.querySelectorAll('.el-tabs__item')].map(e=>e.innerText.trim())`))
  console.log('权重行数:', await ev(`document.querySelectorAll('.weight-grid .weight-row, .weight-item').length`))
  console.log('第一个页签内容:', await ev(`document.querySelector('.el-tab-pane')?.innerText.slice(0, 400)`))
  console.log('输入框值:', await ev(`[...document.querySelectorAll('.el-tab-pane input')].slice(0,8).map(i=>i.value)`))

  await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.innerText.includes('保存权重')||x.innerText.includes('保存配置')); b?.click(); return b?.innerText })()`)
  await sleep(2500)
  console.log('保存提示:', await ev(`[...document.querySelectorAll('.el-message')].map(e=>e.innerText.trim())`))

  await ev(`[...document.querySelectorAll('.nav-item, .el-menu-item')].find(e=>e.innerText.includes('综合排行榜'))?.click()`)
  await sleep(2000)
  const opts = await ev(`(() => { const s = document.querySelector('.el-select'); s?.querySelector('.el-select__wrapper')?.click(); return true })()`)
  await sleep(600)
  console.log('指标选项:', await ev(`[...document.querySelectorAll('.el-select-dropdown__item')].map(e=>e.innerText.trim())`))
  const picked = await ev(`(() => { const it=[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.innerText.includes('经济兑现')); it?.click(); return it?.innerText })()`)
  await sleep(2200)
  console.log('已选:', picked, '| 榜单前3:', await ev(`[...document.querySelectorAll('.el-table__body tr')].slice(0,3).map(r=>r.innerText.replace(/\\n/g,' | '))`))
  console.log('错误:', errors.length ? errors.slice(0,3) : '无')
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
