// Electron 渲染进程冒烟测试（CDP）
// 用法: node tools/e2e-cdp.js 9223 <测试数据目录> <基础图> <高阶图>
const fs = require('fs')

const PORT = process.argv[2] || '9223'
const BASE = process.argv[3]
const ADV = process.argv[4]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && (t.url.includes('5173') || t.url.includes('index.html')))
      if (page) return page
    } catch (e) {
      /* retry */
    }
    await sleep(500)
  }
  throw new Error('找不到可调试的渲染进程')
}

function connect(url) {
  const ws = new WebSocket(url)
  let id = 0
  const pending = new Map()
  const events = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg.result)
    } else if (msg.method) {
      events.push(msg)
    }
  })
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  return {
    ready,
    events,
    send(method, params) {
      const mid = ++id
      return new Promise((resolve, reject) => {
        pending.set(mid, { resolve, reject })
        ws.send(JSON.stringify({ id: mid, method, params }))
      })
    },
    close() {
      ws.close()
    }
  }
}

async function main() {
  const target = await getTarget()
  const cdp = connect(target.webSocketDebuggerUrl)
  await cdp.ready
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')

  const errors = []
  const origEvents = cdp.events
  setInterval(() => {
    for (const e of origEvents.splice(0)) {
      if (e.method === 'Runtime.exceptionThrown') {
        errors.push('EXCEPTION: ' + JSON.stringify(e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails))
      }
      if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
        errors.push('CONSOLE ERROR: ' + e.params.args.map((a) => a.value || a.description).join(' '))
      }
    }
  }, 200)

  async function evaluate(expression) {
    const r = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    })
    if (r.exceptionDetails) {
      throw new Error('eval error: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    }
    return r.result.value
  }

  // 1) 页面基本渲染
  await sleep(1500)
  console.log('标题:', await evaluate('document.title'))
  console.log('导航项:', await evaluate('[...document.querySelectorAll(".nav-item")].map(e=>e.innerText.trim())'))
  console.log('初始页标题:', await evaluate('document.querySelector(".page-title")?.innerText'))

  // 2) 走一遍 OCR + 解析（真实 IPC 调用）
  if (BASE) {
    const paths = [BASE, ADV].filter(Boolean).map((p) => p.replace(/\\/g, '\\\\'))
    const parsed = await evaluate(`(async () => {
      const ocr = await window.api.recognize([${paths.map((p) => `'${p}'`).join(',')}])
      const base = ocr.results[0], adv = ocr.results[1] || null
      return await window.api.parseMatch({ base, advanced: adv, basePath: '${paths[0]}', advancedPath: ${paths[1] ? `'${paths[1]}'` : 'null'} })
    })()`)
    console.log('解析结果: 选手', parsed.players.length, '| 时间', parsed.match_time, '| 时长', parsed.duration, '| 比分', parsed.team_red_kills, ':', parsed.team_blue_kills)
    console.log('警告:', parsed.warnings)

    // 3) 模拟录入入库（英雄/位置补全）
    const positions = ['上单', '打野', '中单', 'ADC', '辅助']
    const players = parsed.players.map((p, i) => ({
      player_id: p.name,
      display_name: p.name + '#' + p.tag,
      name: p.name,
      name_text: p.name_text,
      tag: p.tag,
      team: p.team,
      is_win: p.is_win,
      is_mvp: p.is_mvp,
      champion_name: '暗裔剑魔',
      position: positions[i % 5],
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      gold: p.gold,
      damage: p.damage,
      damage_taken: p.damage_taken,
      participation: p.participation,
      ward: p.ward,
      score: p.score
    }))
    const save = await evaluate(`window.api.db('saveMatch', ${JSON.stringify({
      match_time: parsed.match_time,
      duration: parsed.duration,
      team_red_kills: parsed.team_red_kills,
      team_blue_kills: parsed.team_blue_kills,
      season: 'default',
      players
    })})`)
    console.log('入库:', save)

    const rank = await evaluate(`window.api.db('ranking', { metric: 'avg_score', order: 'desc', season: 'all', minGames: 1 })`)
    console.log('排行榜:', rank.map((x) => `${x.player_id}=${x.avg_score}`).join(', '))
  }

  // 4) 逐页切换，检查渲染
  const pages = ['对局列表', '综合排行榜', '选手详情', '数据管理', '对局录入']
  for (let i = 0; i < pages.length; i++) {
    await evaluate(`[...document.querySelectorAll('.nav-item')].find(e=>e.innerText.includes('${pages[i]}'))?.click()`)
    await sleep(900)
    const info = await evaluate(`(() => {
      const t = document.querySelector('.page-title')?.innerText
      const rows = document.querySelectorAll('.el-table__body tr').length
      const empty = [...document.querySelectorAll('.empty-tip')].map(e=>e.innerText)
      return { t, rows, empty }
    })()`)
    console.log(`页面[${pages[i]}] ->`, JSON.stringify(info))
  }

  await sleep(400)
  console.log('运行期错误:', errors.length ? errors : '无')
  cdp.close()
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('E2E FAILED:', e.message)
    process.exit(1)
  })
