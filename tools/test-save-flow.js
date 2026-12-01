// 真实 UI 保存流程（全部用鼠标点击，不碰组件内部状态）
// 用法: node tools/test-save-flow.js 9225 "<基础图>" "<高阶图>"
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
  const errors = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || 'exception')
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' '))
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) =>
    new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const evaluate = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || JSON.stringify(m.result.exceptionDetails))
    return m.result?.result?.value
  }
  await send('Runtime.enable')
  await sleep(1200)

  async function drop(index, file) {
    const rect = await evaluate(`(() => { const z = document.querySelectorAll('.drop-zone')[${index}]; const r = z.getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()`)
    const data = { items: [], files: [file], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await send('Input.dispatchDragEvent', { type, x: rect.x, y: rect.y, data })
      await sleep(350)
    }
  }

  await drop(0, BASE)
  await drop(1, ADV)
  await sleep(1200)

  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('识别'))?.click()`)
  for (let i = 0; i < 40; i++) {
    await sleep(1000)
    const done = await evaluate(`!document.querySelector('.el-button.is-loading') && document.querySelectorAll('.edit-table .el-table__body tr').length >= 10`)
    if (done) break
  }
  console.log('编辑表行数:', await evaluate(`document.querySelectorAll('.edit-table .el-table__body tr').length`))

  // 逐行点选英雄与位置（真实点击）
  for (let i = 0; i < 10; i++) {
    for (let sel = 0; sel < 2; sel++) {
      const ok = await evaluate(`(() => {
        const row = document.querySelectorAll('.edit-table .el-table__body tr')[${i}]
        if (!row) return 'no-row'
        const sels = row.querySelectorAll('.el-select')
        const el = sels[${sel}]
        if (!el) return 'no-select'
        el.querySelector('.el-select__wrapper')?.click()
        return 'clicked'
      })()`)
      await sleep(320)
      const picked = await evaluate(`(() => {
        const items = [...document.querySelectorAll('.el-select-dropdown__item')].filter(e=>e.offsetParent !== null)
        if (!items.length) return 'no-item'
        const target = items[${sel === 0 ? i : i % 5}]
        if (!target) return 'short-list'
        target.click()
        return target.innerText.trim()
      })()`)
      await sleep(260)
      if (ok !== 'clicked' || picked === 'no-item') console.log(`行${i} 列${sel} 异常:`, ok, picked)
    }
  }
  await sleep(1200)
  console.log('表格前两行:', await evaluate(`[...document.querySelectorAll('.edit-table .el-table__body tr')].slice(0,2).map(r=>r.innerText.replace(/\\n/g,' | '))`))
  console.log('未选英雄数:', await evaluate(`[...document.querySelectorAll('.edit-table .el-table__body tr')].filter(r=>r.innerText.includes('选择英雄')).length`))
  console.log('未选位置数:', await evaluate(`[...document.querySelectorAll('.edit-table .el-table__body tr')].filter(r=>r.innerText.includes('位置')).length`))

  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('确认入库'))?.click()`)
  await sleep(3500)
  console.log('提示:', await evaluate(`[...document.querySelectorAll('.el-message')].map(e=>e.innerText.trim())`))
  console.log('当前页:', await evaluate(`document.querySelector('.page-title')?.innerText`))
  console.log('对局数:', await evaluate(`(async () => (await window.api.db('dbStats')).matches)()`))
  console.log('运行期错误:', errors.length ? errors.slice(0, 3) : '无')
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
