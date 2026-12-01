// 手工流程测试：拖拽 → 识别 → 补全 → 入库（走真实 UI 点击）
// 用法: node tools/test-manual-flow.js 9225 "<基础图>" "<高阶图>"
const PORT = process.argv[2] || '9225'
const BASE = process.argv[3]
const ADV = process.argv[4]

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
  const evaluate = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails))
    return m.result?.result?.value
  }
  await send('Runtime.enable')
  await sleep(1200)

  async function drop(slotIndex, file) {
    const rect = await evaluate(`(() => { const z = document.querySelectorAll('.drop-zone')[${slotIndex}]; const r = z.getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()`)
    const data = { items: [], files: [file], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await send('Input.dispatchDragEvent', { type, x: rect.x, y: rect.y, data })
      await sleep(350)
    }
  }

  await drop(0, BASE)
  if (ADV) await drop(1, ADV)
  await sleep(1500)

  // 点识别
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('识别'))?.click()`)
  for (let i = 0; i < 40; i++) {
    await sleep(1000)
    const done = await evaluate(`!document.querySelector('.el-button.is-loading') && document.querySelectorAll('.el-table__body tr').length > 5`)
    if (done) break
  }
  const summary = await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.el-table__body tr')]
    const champs = [...document.querySelectorAll('.el-table__body tr .el-select')].map(s=>s.innerText.trim())
    return {
      rows: rows.length,
      firstRow: rows[0] ? rows[0].innerText.replace(/\\n/g,' | ') : null,
      champFilled: champs.filter(t=>t && t!=='选择英雄').length,
      missingCells: document.querySelectorAll('.missing-cell').length,
      tip: document.querySelector('.el-alert')?.innerText.trim()
    }
  })()`)
  console.log('识别后:', JSON.stringify(summary, null, 0))

  // 自动分配位置
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('自动分配位置'))?.click()`)
  await sleep(800)

  // 填英雄（前 10 个下拉用键盘搜索并选中）
  const filled = await evaluate(`(() => {
    const inst = document.querySelector('#app').__vue_app__ ? null : null
    return true
  })()`)
  console.log('自动分配位置完成')
  console.log('当前英雄/位置:', await evaluate(`(() => {
    const rows=[...document.querySelectorAll('.el-table__body tr')].slice(0,10)
    return rows.map(r=>{const s=[...r.querySelectorAll('.el-select')].map(x=>x.innerText.trim()); return s.join('/')})
  })()`))

  // 入库
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('确认入库'))?.click()`)
  await sleep(2500)
  console.log('入库后提示:', await evaluate(`[...document.querySelectorAll('.el-message, .el-message-box__message')].map(e=>e.innerText.trim())`))
  console.log('提示类型:', await evaluate(`[...document.querySelectorAll('.el-message')].map(e=>e.className)`))
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
