// 把真实识别结果灌入录入页，验证编辑表格渲染：node tools/fill-import.js 9223 <基础图> <高阶图>
const fs = require('fs')
const path = require('path')

const PORT = process.argv[2] || '9223'
const BASE = (process.argv[3] || '').replace(/\\/g, '\\\\')
const ADV = (process.argv[4] || '').replace(/\\/g, '\\\\')
const OUT = path.join(__dirname, '..', 'shots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page' && t.url.includes('5173'))
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let id = 0
  const pend = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)(m.result)
      pend.delete(m.id)
    }
  })
  await new Promise((r) => ws.addEventListener('open', r))
  const send = (method, params) =>
    new Promise((r) => {
      const i = ++id
      pend.set(i, r)
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  const ev = async (expr) => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true })
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails))
    return res.result?.value
  }

  await ev(`[...document.querySelectorAll('.nav-item')].find(e=>e.innerText.includes('对局录入'))?.click()`)
  await sleep(800)

  const setup = `(() => {
    const root = document.querySelector('.app-shell')?.__vueParentComponent
    const check = (inst) => {
      if (!inst) return null
      const st = inst.setupState
      if (st && typeof st.applyResult === 'function') return inst
      return scan(inst.subTree)
    }
    const scan = (vnode) => {
      if (!vnode || typeof vnode !== 'object') return null
      if (vnode.component) { const r = check(vnode.component); if (r) return r }
      const ch = vnode.children
      if (Array.isArray(ch)) { for (const c of ch) { const r = scan(c); if (r) return r } }
      return null
    }
    return check(root)
  })()`

  const ok = await ev(`window.__imp = ${setup}; !!window.__imp`)
  if (!ok) throw new Error('找不到录入页组件实例')

  const parsed = await ev(`(async () => {
    const ocr = await window.api.recognize(['${BASE}','${ADV}'])
    const base = ocr.results[0], adv = ocr.results[1] || null
    const p = await window.api.parseMatch({ base, advanced: adv, basePath: '${BASE}', advancedPath: '${ADV}' })
    await window.__imp.setupState.applyResult(p)
    window.__imp.setupState.advImg = { path: '${ADV}', dataUrl: await window.api.readImageDataUrl('${ADV}') }
    window.__imp.setupState.baseImg = { path: '${BASE}', dataUrl: await window.api.readImageDataUrl('${BASE}') }
    return { n: p.players.length, t: p.match_time }
  })()`)
  console.log('已灌入识别结果:', parsed)
  await sleep(1200)

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  fs.writeFileSync(path.join(OUT, 'import-edit.png'), Buffer.from(shot.data, 'base64'))
  console.log('saved shots/import-edit.png')
  ws.close()
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('FAILED:', e.message)
    process.exit(1)
  })
