// 端到端验证「按头像识英雄」：走真实 recognize() 流程，检查英雄列是否自动填上
// 用法: node tools/test-avatar-ui.js 9225 7.png 8.png
const fs = require('fs')
const path = require('path')

const PORT = process.argv[2] || '9225'
const BASE_NAME = process.argv[3] || '7.png'
const ADV_NAME = process.argv[4] || '8.png'
const DIR = path.join(__dirname, '..', '战绩图')
const BASE = path.join(DIR, BASE_NAME).replace(/\\/g, '\\\\')
const ADV = path.join(DIR, ADV_NAME).replace(/\\/g, '\\\\')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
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
    const res = await send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    })
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text))
    return res.result?.value
  }

  await ev('[...document.querySelectorAll(".nav-item")].find(e=>e.innerText.includes("对局录入"))?.click()')
  await sleep(600)

  const finder = `(() => {
    const scan = (v) => {
      if (!v || typeof v !== 'object') return null
      if (v.subTree) {
        const st = v.setupState
        if (st && typeof st.recognize === 'function') return v
        return scan(v.subTree)
      }
      if (v.component) {
        const st = v.component.setupState
        if (st && typeof st.recognize === 'function') return v.component
        const r = scan(v.component.subTree)
        if (r) return r
      }
      const ch = v.children
      if (Array.isArray(ch)) for (const c of ch) { const r = scan(c); if (r) return r }
      else if (ch && typeof ch === 'object') return scan(ch)
      return null
    }
    return scan(document.querySelector('.app-shell')?.__vueParentComponent)
  })()`

  const ok = await ev(`window.__imp = ${finder}; !!window.__imp`)
  if (!ok) throw new Error('找不到录入页组件')

  // 设置两张图，然后调用真实 recognize()
  const t0 = Date.now()
  const res = await ev(`(async () => {
    const st = window.__imp.setupState
    st.baseImg = { path: '${BASE}', dataUrl: await window.api.readImageDataUrl('${BASE}') }
    st.advImg = { path: '${ADV}', dataUrl: await window.api.readImageDataUrl('${ADV}') }
    await st.recognize()
    return st.rows.map(r => ({
      name: r.player_id,
      champion: r.champion_name,
      ok: r.avatar_ok,
      guess: r.avatar_guess,
      pos: r.position,
      from: r.pos_from,
      conf: r.pos_conf == null ? null : Math.round(r.pos_conf * 100) / 100
    }))
  })()`)
  const ms = Date.now() - t0
  console.log(`recognize() 完成，用时 ${(ms / 1000).toFixed(1)}s`)
  console.table(res)
  const filled = res.filter((r) => r.champion).length
  const guessed = res.filter((r) => !r.champion && r.guess).length
  console.log(`自动填入 ${filled} 个，待确认 ${guessed} 个`)
  console.log('警告：', JSON.stringify(await ev('window.__imp.setupState.warnings')))

  await sleep(800)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  fs.writeFileSync(path.join(__dirname, '..', 'shots', 'avatar-ui.png'), Buffer.from(shot.data, 'base64'))
  console.log('已保存 shots/avatar-ui.png')
  ws.close()
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('FAILED:', e.message)
    process.exit(1)
  })
