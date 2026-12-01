// 真实拖拽测试（CDP Input.dispatchDragEvent，带真实文件路径）
// 用法: node tools/test-drop.js 9225 "<图片绝对路径>"
const PORT = process.argv[2] || '9225'
const FILE = process.argv[3]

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
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails))
    return m.result?.result?.value
  }
  await send('Runtime.enable')
  await new Promise((r) => setTimeout(r, 1200))

  console.log('api.getPathForFile 类型:', await evaluate('typeof window.api.getPathForFile'))

  const rect = await evaluate(`(() => { const z = document.querySelectorAll('.drop-zone')[0]; const r = z.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`)
  const data = { items: [], files: [FILE], dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await send('Input.dispatchDragEvent', { type, x: Math.round(rect.x), y: Math.round(rect.y), data })
    await new Promise((r) => setTimeout(r, 400))
  }
  await new Promise((r) => setTimeout(r, 2500))
  console.log('基础槽位状态:', await evaluate(`(() => {
    const z = document.querySelectorAll('.drop-zone')[0]
    return { hasImg: !!z.querySelector('img'), text: z.innerText.trim().slice(0, 40), disabled: z.classList.contains('filled') }
  })()`))
  console.log('识别按钮可用:', await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b=>b.innerText.includes('识别')); return b ? !b.disabled : null })()`))
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
