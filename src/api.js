// 与后端通信的薄封装：桌面版走 Electron IPC，网页版走 /api/*
import { reactive } from 'vue'

// ---------------- 网页版适配层 ----------------
function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename || 'export.csv'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
    a.remove()
  }, 1000)
}

function csvText(headers, rows) {
  const esc = (v) => {
    if (v == null) return ''
    const s = String(v)
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  const lines = [headers.map(esc).join(',')]
  for (const r of rows || []) lines.push(r.map(esc).join(','))
  return '\ufeff' + lines.join('\r\n')
}

// 恢复上传走 XHR，才能拿到真实的上传字节进度；fetch 目前不暴露 upload progress。
function canceledError() {
  const e = new Error('下载已取消')
  e.name = 'AbortError'
  return e
}

function postBinaryWithProgress(url, body, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url, true)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.withCredentials = true
    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || !ev.total) return
      const ratio = Math.max(0, Math.min(1, ev.loaded / ev.total))
      onProgress({
        phase: 'upload',
        loaded: ev.loaded,
        total: ev.total,
        percent: 6 + ratio * 74,
        message: ratio >= 1 ? '上传完成，等待服务器处理…' : '正在上传备份文件…'
      })
    }
    xhr.upload.onload = () => {
      onProgress({ phase: 'process', percent: 82, message: '上传完成，服务器正在解压、校验并覆盖数据…' })
    }
    xhr.onload = () => {
      let j = {}
      try {
        j = JSON.parse(xhr.responseText || '{}')
      } catch (_) { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && j.ok) resolve(j)
      else reject(new Error(j.error || `恢复失败（HTTP ${xhr.status}）`))
    }
    xhr.onerror = () => reject(new Error('网络中断，恢复失败；请检查服务是否仍在运行'))
    xhr.ontimeout = () => reject(new Error('恢复请求超时'))
    xhr.send(body)
  })
}

async function postJson(url, body, { timeout = 30000, signal, headers: extraHeaders } = {}) {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, timeout)
  const forwardAbort = () => ctrl.abort()
  if (signal) {
    if (signal.aborted) ctrl.abort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
      credentials: 'same-origin',
      body: JSON.stringify(body ?? {}),
      signal: ctrl.signal
    })
    let j = null
    try {
      j = await r.json()
    } catch (e) {
      throw new Error('服务端返回异常（HTTP ' + r.status + '）')
    }
    if (!r.ok || j.ok === false) throw new Error(j.error || '请求失败（' + r.status + '）')
    return j
  } catch (e) {
    if (timedOut) throw new Error('请求超时，请检查网络后重试')
    if (ctrl.signal.aborted || e?.name === 'AbortError') throw new Error('请求已取消')
    throw e
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', forwardAbort)
  }
}

async function getJson(url, { timeout = 15000, signal, retry = 0 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retry; attempt += 1) {
    const ctrl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, timeout)
    const forwardAbort = () => ctrl.abort()
    if (signal) {
      if (signal.aborted) ctrl.abort()
      else signal.addEventListener('abort', forwardAbort, { once: true })
    }
    try {
      const r = await fetch(url, { credentials: 'same-origin', signal: ctrl.signal })
      let j = null
      try {
        j = await r.json()
      } catch (e) {
        throw new Error('服务端返回异常（HTTP ' + r.status + '）')
      }
      if (!r.ok || j.ok === false) {
        const err = new Error(j.error || '请求失败（' + r.status + '）')
        err.status = r.status
        throw err
      }
      return j
    } catch (e) {
      lastError = timedOut ? new Error('请求超时，请检查网络后重试') : e
      if (signal?.aborted || e?.name === 'AbortError') throw new Error('请求已取消')
      const retryable = timedOut || !e.status || e.status >= 500
      if (!retryable || attempt >= retry) throw lastError
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', forwardAbort)
    }
  }
  throw lastError || new Error('请求失败')
}

function pickFiles(multiple = true, accept = 'image/*') {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    document.body.appendChild(input)

    let settled = false
    let timer = null
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('focus', onWindowFocus)
      input.remove()
    }
    const finish = (files) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(files)
    }
    const onChange = () => finish(Array.from(input.files || []))
    // 新版浏览器在用户点“取消”时会派发 cancel；旧浏览器再靠 focus 兜底。
    const onCancel = () => finish([])
    const onWindowFocus = () => {
      // 文件对话框关闭后 change 可能晚于 focus 一两百毫秒，给足时间再判断取消。
      timer = setTimeout(() => {
        if (!settled && document.body.contains(input) && !input.files.length) finish([])
      }, 1200)
    }

    input.addEventListener('change', onChange, { once: true })
    input.addEventListener('cancel', onCancel, { once: true })
    window.addEventListener('focus', onWindowFocus, { once: true })
    input.click()
  })
}

async function uploadOne(file, onProgress) {
  // 用 XHR 而不是 fetch，才能拿到上传进度
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/upload')
    xhr.withCredentials = true
    xhr.timeout = 120000
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name || 'shot.png'))
    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable) return
        const pct = ev.total > 0 ? Math.min(100, Math.round((ev.loaded / ev.total) * 100)) : 0
        onProgress(pct, { phase: pct >= 100 ? 'saving' : 'uploading' })
      }
      // 字节发完就告诉界面“等服务器确认”，不要把它伪装成 99% 继续传。
      xhr.upload.onload = () => onProgress(100, { phase: 'saving' })
    }
    xhr.onload = () => {
      try {
        const j = JSON.parse(xhr.responseText || '{}')
        if (xhr.status < 200 || xhr.status >= 300 || !j.ok) {
          reject(new Error(j.error || `上传失败（HTTP ${xhr.status}）`))
          return
        }
        if (typeof onProgress === 'function') onProgress(100, { phase: 'ready' })
        resolve(j.id)
      } catch (e) {
        reject(new Error('上传返回解析失败'))
      }
    }
    xhr.onerror = () => reject(new Error('上传失败，请检查网络'))
    xhr.ontimeout = () => reject(new Error('上传超时，请检查网络后重试'))
    xhr.onabort = () => reject(new Error('上传已取消'))
    xhr.send(file)
  })
}

function installWebApi() {
  if (window.api) return
  window.api = {
    web: true,
    async db(action, payload) {
      const j = await postJson('/api/db/' + action, payload ?? {}, { timeout: 60000 })
      return j.data
    },
    async appInfo() {
      try {
        const j = await getJson('/api/config', { timeout: 10000 })
        return { dataDir: j.dataDir || '服务器统一存储', version: j.version, dev: false, web: true }
      } catch (e) {
        return { dataDir: '服务器统一存储', version: '', dev: false, web: true }
      }
    },
    async openDataDir() {
      return { ok: false, error: '网页版不能直接打开服务器目录' }
    },
    async pickImages() {
      const files = await pickFiles(true)
      const ids = []
      for (const f of files) {
        try {
          ids.push(await uploadOne(f))
        } catch (e) {
          console.warn('上传失败', e)
        }
      }
      return ids
    },
    async pickFiles(multiple = true) {
      return pickFiles(multiple)
    },
    async uploadFile(file, onProgress) {
      return uploadOne(file, onProgress)
    },
    async importImages(paths) {
      // 网页版上传时已经落到服务器，这里原样返回
      return paths || []
    },
    async readImageDataUrl(p, { thumb = false, width = 960 } = {}) {
      if (!p) return null
      const s = String(p)
      const isUpload = /^[a-f0-9]{24}\.(png|jpg|jpeg|webp|bmp)$/i.test(s)
      if (thumb) {
        const w = Math.max(240, Math.min(1600, Number(width) || 960))
        if (isUpload) return `/api/thumb/image/${s}?w=${w}`
        const name = s.split(/[\\/]/).pop()
        return `/api/thumb/shot/${encodeURIComponent(name)}?w=${w}`
      }
      if (isUpload) return '/api/image/' + s
      const name = s.split(/[\\/]/).pop()
      return '/api/shot/' + encodeURIComponent(name)
    },
    async readClipboardImage() {
      if (!navigator.clipboard || !navigator.clipboard.read) throw new Error('当前浏览器不支持读取剪贴板图片，请用「点击选择」上传')
      const items = await navigator.clipboard.read()
      for (const it of items) {
        const type = (it.types || []).find((t) => t.startsWith('image/'))
        if (!type) continue
        const blob = await it.getType(type)
        const file = new File([blob], 'clip-' + Date.now() + '.png', { type })
        const id = await uploadOne(file)
        return { path: id }
      }
      throw new Error('剪贴板里没有图片')
    },
    async readClipboardFile() {
      if (!navigator.clipboard || !navigator.clipboard.read) return null
      const items = await navigator.clipboard.read()
      for (const it of items) {
        const type = (it.types || []).find((t) => t.startsWith('image/'))
        if (!type) continue
        const blob = await it.getType(type)
        return new File([blob], 'clip-' + Date.now() + '.png', { type })
      }
      return null
    },
    async recognize(paths, options = {}) {
      const { requestId, ...rest } = options
      const headers = requestId ? { 'x-ocr-request': String(requestId) } : undefined
      const j = await postJson('/api/ocr', { ids: paths }, { timeout: 600000, ...rest, headers })
      return { results: j.results }
    },
    async ocrStatus(requestId, options = {}) {
      const qs = requestId ? '?requestId=' + encodeURIComponent(requestId) : ''
      return getJson('/api/ocr/status' + qs, { timeout: 10000, retry: 1, ...options })
    },
    async ocrCancel(requestId, options = {}) {
      return postJson('/api/ocr/cancel', { requestId }, { timeout: 10000, ...options })
    },
    async parseMatch(payload, options = {}) {
      const j = await postJson('/api/parse/match', payload, { timeout: 60000, ...options })
      return j.data
    },
    async parseText(payload, options = {}) {
      return postJson('/api/parse/text', payload, { timeout: 60000, ...options })
    },
    async matchAvatars(payload, options = {}) {
      return postJson('/api/avatars', payload, { timeout: 60000, ...options })
    },
    async exportCsv({ filename, headers, rows }) {
      const blob = new Blob([csvText(headers, rows)], { type: 'text/csv;charset=utf-8' })
      downloadBlob(filename, blob)
      return { ok: true, path: '浏览器下载：' + filename }
    },
    async backupDb(onProgress = () => {}, signal = null) {
      if (signal?.aborted) throw canceledError()
      onProgress({ phase: 'server', percent: 8, message: '服务器正在打包数据库、账号、截图和赛季信息…' })
      const r = await fetch('/api/admin/backup', { credentials: 'same-origin', signal })
      if (!r.ok) {
        let msg = '备份失败'
        try {
          const j = await r.json()
          msg = j.error || msg
        } catch (_) { /* ignore */ }
        throw new Error(msg)
      }
      if (signal?.aborted) throw canceledError()
      const cd = r.headers.get('content-disposition') || ''
      const m = /filename="([^"]+)"/.exec(cd)
      const name = m ? m[1] : `civilwar-full-${Date.now()}.tar.gz`
      const total = Number(r.headers.get('content-length')) || 0
      let blob
      if (r.body && typeof r.body.getReader === 'function') {
        const reader = r.body.getReader()
        const chunks = []
        let received = 0
        while (true) {
          if (signal?.aborted) {
            try {
              await reader.cancel()
            } catch (_) { /* ignore */ }
            throw canceledError()
          }
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          received += value.length
          const percent = total
            ? 45 + Math.min(50, (received / total) * 50)
            : Math.min(92, 45 + received / (1024 * 1024) * 0.8)
          onProgress({
            phase: 'download',
            loaded: received,
            total,
            percent,
            message: total ? '正在下载完整备份…' : '正在接收完整备份…'
          })
        }
        blob = new Blob(chunks, { type: 'application/gzip' })
      } else {
        onProgress({ phase: 'download', percent: 60, message: '正在下载完整备份…' })
        blob = await r.blob()
      }
      if (signal?.aborted) throw canceledError()
      onProgress({ phase: 'done', percent: 100, message: '备份已生成，正在交给浏览器保存…' })
      downloadBlob(name, blob)
      return { ok: true, path: '浏览器下载：' + name }
    },
    async restoreDb(onProgress = () => {}) {
      const files = await pickFiles(false, '.tar.gz,.tgz,.db,application/gzip,application/x-sqlite3')
      if (!files.length) return { ok: false }
      onProgress({ phase: 'read', percent: 3, message: '正在读取备份文件…' })
      const buf = await files[0].arrayBuffer()
      onProgress({ phase: 'upload', loaded: 0, total: buf.byteLength, percent: 6, message: '正在上传备份文件…' })
      const j = await postBinaryWithProgress(
        '/api/admin/restore',
        buf,
        (p) => onProgress({ ...p, message: p.message || '正在上传备份文件…' })
      )
      onProgress({ phase: 'done', percent: 100, message: '恢复完成，正在刷新页面…' })
      return { ok: true, backup: j.backup, autoBackup: j.autoBackup, legacy: !!j.legacy, relogin: !j.legacy }
    },
    authMe: null
  }
}

if (typeof window !== 'undefined') installWebApi()

export const api = window.api

// 轻量跨页状态（比如从排行榜点进某个选手）
export const ui = reactive({ focusPlayer: null, focusPerson: null })

export const db = (action, payload) => window.api.db(action, payload)

// ---------------- 访客自选评分模型 ----------------
// 每个浏览器各自记住想看 3.0 还是 4.0，互不影响，也不改服务器默认设置
const VIEW_MODEL_KEY = 'cw_view_model'

export function getViewModel() {
  try {
    const v = localStorage.getItem(VIEW_MODEL_KEY)
    if (v === 'default' || v === 'optimized') return v
  } catch (e) {
    /* 隐私模式下拿不到 localStorage 就用默认 */
  }
  return null
}

export function setViewModel(id) {
  if (id !== 'default' && id !== 'optimized') return
  try {
    localStorage.setItem(VIEW_MODEL_KEY, id)
  } catch (e) {
    /* ignore */
  }
}

/** 没选过时跟随管理员设置的默认模型 */
export async function resolveViewModel() {
  const saved = getViewModel()
  if (saved) return saved
  try {
    const info = await db('scoringInfo')
    return (info && info.model && info.model.id) || 'default'
  } catch (e) {
    return 'default'
  }
}


export const POSITIONS = ['上单', '打野', '中单', 'ADC', '辅助']

export const METRICS = [
  { key: 'avg_score', label: '综合评分', unit: '', digits: 1, kind: 'score' },
  { key: 'win_rate', label: '胜率', unit: '%', digits: 1, kind: 'pct' },
  { key: 'games', label: '总场次', unit: '场', digits: 0 },
  { key: 'wins', label: '胜场', unit: '场', digits: 0 },
  { key: 'avg_kda', label: '场均KDA', unit: '', digits: 2 },
  { key: 'avg_kills', label: '场均击杀', unit: '', digits: 2 },
  { key: 'avg_deaths', label: '场均死亡', unit: '', digits: 2 },
  { key: 'avg_assists', label: '场均助攻', unit: '', digits: 2 },
  { key: 'avg_damage', label: '场均伤害', unit: '', digits: 0, group: 1 },
  { key: 'avg_tank', label: '场均承伤', unit: '', digits: 0, group: 1 },
  { key: 'avg_gold', label: '场均经济', unit: '', digits: 0, group: 1 },
  { key: 'avg_damage_ratio', label: '场均伤害占比', unit: '%', digits: 1 },
  { key: 'avg_tank_ratio', label: '场均承伤占比', unit: '%', digits: 1 },
  { key: 'avg_damage_conversion', label: '场均伤害转化率', unit: ' 倍', digits: 2 },
  { key: 'avg_tank_conversion', label: '场均承伤差', unit: ' pt', digits: 2 },
  { key: 'avg_participation', label: '场均参团率', unit: '%', digits: 1 },
  { key: 'avg_economy', label: '场均经济兑现率', unit: '', digits: 2 },
  { key: 'avg_damage_per_min', label: '分钟伤害', unit: '', digits: 0 },
  { key: 'avg_ward_per_min', label: '分钟插眼', unit: '', digits: 2 },
  { key: 'avg_ward', label: '场均插眼', unit: '', digits: 1 },
  { key: 'mvp_count', label: 'MVP次数', unit: '次', digits: 0 }
]

// 优化模型 4.0 的九项关键指标（只有选 4.0 视图时出现在排序下拉里）
export const V4_METRICS = [
  { key: 'v4_damage_ratio', label: '伤害占比', unit: '%', digits: 1, kind: 'pct' },
  { key: 'v4_damage_conversion', label: '伤转率', unit: '', digits: 2 },
  { key: 'v4_tank_ratio', label: '承伤占比', unit: '%', digits: 1, kind: 'pct' },
  { key: 'v4_participation', label: '参团率', unit: '%', digits: 1, kind: 'pct' },
  { key: 'v4_kda', label: '标准KDA', unit: '', digits: 2 },
  { key: 'avg_death_share', label: '死亡占比', unit: '%', digits: 1, kind: 'pct' },
  { key: 'v4_ward_per_min', label: '分钟插眼', unit: '', digits: 2 },
  { key: 'avg_lane_gold_diff', label: '对位经济差', unit: '', digits: 1 },
  { key: 'avg_lane_damage_diff', label: '对位伤害差', unit: '', digits: 1 }
]

export function metricDef(key) {
  return METRICS.find((m) => m.key === key) || V4_METRICS.find((m) => m.key === key) || METRICS[0]
}

export function fmt(v, digits = 1, fallback = '—') {
  if (v == null || v === '' || Number.isNaN(Number(v))) return fallback
  const n = Number(v)
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function kNumber(v) {
  if (v == null || v === '') return '—'
  const n = Number(v)
  if (Math.abs(n) >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(n)
}

export function viewValue(row, key) {
  const def = metricDef(key)
  return fmt(row && row[key], def.digits)
}

// 标签字段在库里是 JSON 字符串，统一在这里安全解析
export function parseTags(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v : []
  } catch (e) {
    return []
  }
}
