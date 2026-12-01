const PORT = process.argv[2] || '9223'
async function main() {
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
  const ev = async (expr) => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) return 'ERR ' + JSON.stringify(res.exceptionDetails).slice(0, 300)
    return res.result?.value
  }
  console.log(await ev(`(() => {
    const el = document.querySelector('.main')
    const out = []
    let inst = el && el.__vueParentComponent
    let guard = 0
    while (inst && guard++ < 8) {
      out.push({
        name: inst.type?.name || inst.type?.__name || String(inst.type),
        keys: Object.keys(inst.setupState || {}).slice(0, 12),
        raw: inst.devtoolsRawSetupState ? Object.keys(inst.devtoolsRawSetupState).slice(0, 12) : null,
        ctxKeys: Object.keys(inst.ctx || {}).slice(0, 8)
      })
      inst = inst.parent
    }
    return out
  })()`))
  ws.close()
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1) })
