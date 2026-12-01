// 文字录入 UI 全流程测试：切模式 → 粘文本 → 解析 → 入库 → 检查展示无尾号
// 用法: node tools/test-text-ui.js 9225
const PORT = process.argv[2] || '9225'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SAMPLE = `对局信息
对局时间：11-29 23:29
比赛时长：25
败方击杀：17
胜方击杀：28

阵营 | 选手 | 英雄 | 位置 | 击杀 | 死亡 | 助攻 | 金钱 | 英雄伤害 | 承受伤害 | 参团率 | 插眼 | 评价 | MVP
败方 | dyuzz#25468 | 阿卡丽 | 上单 | 3 | 7 | 3 | 9350 | 13700 | 20100 | 35.3 | 10 | 7.7 |
败方 | 喝水时咂咂咂 | 剑魔 | 打野 | 1 | 3 | 7 | 5930 | 2900 | 11200 | 47.1 | 29 | 6.2 |
败方 | 很老很急悄的俏皮 | EZ | 中单 | 2 | 2 | 7 | 8380 | 5200 | 16900 | 52.9 | 6 | 9.9 | 1
败方 | 世界第一上单 | 发条魔灵 | ADC | 2 | 10 | 7 | 8100 | 17000 | 22300 | 52.9 | 10 | 6.0 |
败方 | 是小阿妄啊 | 诺手 | 辅助 | 9 | 6 | 2 | 11380 | 13800 | 20500 | 64.7 | 8 | 9.5 |
胜方 | 小许小许以身相许 | 寒冰射手 | 上单 | 4 | 5 | 4 | 7580 | 11700 | | | | 5.5 |
胜方 | 痴心瘾 | 亚索 | 打野 | 7 | 4 | 10 | 12810 | 17000 | | | | 12.1 |
胜方 | 沉言化气丸 | 李青 | 中单 | 9 | 1 | 8 | 10590 | 22300 | | | | 14.1 | 1
胜方 | 挽月华 | 伊泽瑞尔 | ADC | 4 | 5 | 9 | 13140 | 12700 | | | | 8.9 |
胜方 | 半打西瓜 | 蕾欧娜 | 辅助 | 4 | 2 | 12 | 7890 | 12900 | | | | 8.6 |`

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
  const send = (method, params) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const evaluate = async (expression) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || JSON.stringify(m.result.exceptionDetails))
    return m.result?.result?.value
  }
  await send('Runtime.enable')
  await sleep(1500)

  await evaluate(`[...document.querySelectorAll('.nav-item')].find(e=>e.innerText.includes('对局录入'))?.click()`)
  await sleep(900)

  // 切到文字录入
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll('.el-radio-button')].find(e=>e.innerText.includes('文字录入'))
    btn?.querySelector('input')?.click() || btn?.click()
    return !!btn
  })()`)
  await sleep(600)
  console.log('文字模式可见:', await evaluate(`!!document.querySelector('.text-steps')`))

  // 填文本
  await evaluate(`(() => {
    const ta = document.querySelector('.text-mode textarea') || [...document.querySelectorAll('textarea')].pop()
    if (!ta) return 'no-textarea'
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, ${JSON.stringify(SAMPLE)})
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    return 'ok'
  })()`)
  await sleep(500)

  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('解析文字'))?.click()`)
  for (let i = 0; i < 15; i++) {
    await sleep(700)
    const n = await evaluate(`document.querySelectorAll('.edit-table .el-table__body tr').length`)
    if (n >= 10) break
  }
  console.log('表格行数:', await evaluate(`document.querySelectorAll('.edit-table .el-table__body tr').length`))
  console.log('前两行:', await evaluate(`[...document.querySelectorAll('.edit-table .el-table__body tr')].slice(0,2).map(r=>r.innerText.replace(/\\n/g,' | '))`))
  console.log('英雄未选数:', await evaluate(`[...document.querySelectorAll('.edit-table .el-table__body tr')].filter(r=>r.innerText.includes('选择英雄')).length`))
  console.log('进度文字:', await evaluate(`document.querySelector('.text-steps')?.parentElement?.innerText.match(/已解析[^\\n]*/)?.[0] || ''`))
  console.log('警告:', await evaluate(`[...document.querySelectorAll('.el-alert__title')].map(e=>e.innerText)`))

  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.innerText.includes('确认入库'))?.click()`)
  await sleep(3000)
  console.log('提示:', await evaluate(`[...document.querySelectorAll('.el-message')].map(e=>e.innerText.trim())`))
  console.log('弹窗:', await evaluate(`[...document.querySelectorAll('.el-message-box__message')].map(e=>e.innerText.trim())`))
  console.log('当前页:', await evaluate(`document.querySelector('.page-title')?.innerText`))
  console.log('库里选手:', await evaluate(`(async () => (await window.api.db('listPlayers')).map(p=>p.display_name||p.player_id))()`))
  const rank = await evaluate(`(async () => (await window.api.db('ranking', {metric:'avg_score', order:'desc', season:'all', minGames:1})).map(r=>r.name))()`)
  console.log('排行榜名:', rank)
  console.log('运行期错误:', errors.length ? errors.slice(0, 3) : '无')
  ws.close()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
