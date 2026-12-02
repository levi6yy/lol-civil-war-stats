// 桌面版完整备份/恢复：数据库 + 截图 + 如果存在的账号/密钥文件
const fs = require('fs')
const path = require('path')
const os = require('os')
const tar = require('tar')

function exists(p) {
  try {
    return fs.existsSync(p)
  } catch (_) {
    return false
  }
}
function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true })
}
function remove(p) {
  fs.rmSync(p, { recursive: true, force: true })
}
function copy(src, dest) {
  if (!exists(src)) return false
  ensureDir(path.dirname(dest))
  fs.cpSync(src, dest, { recursive: true, force: true })
  return true
}
function countFiles(dir) {
  if (!exists(dir)) return 0
  let n = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) n += countFiles(p)
    else if (e.isFile()) n += 1
  }
  return n
}
function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

async function createDesktopBackup({ dataDir, shotDir, db, outFile }) {
  if (!exists(path.join(dataDir, 'civilwar.db'))) throw new Error('数据库文件不存在，无法备份')
  if (db && typeof db.save === 'function') db.save()
  ensureDir(path.dirname(outFile))
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-desktop-backup-'))
  try {
    copy(path.join(dataDir, 'civilwar.db'), path.join(stage, 'civilwar.db'))
    copy(path.join(dataDir, 'users.json'), path.join(stage, 'users.json'))
    copy(path.join(dataDir, 'secret.key'), path.join(stage, 'secret.key'))
    copy(shotDir, path.join(stage, 'screenshots'))
    copy(path.join(dataDir, 'uploads'), path.join(stage, 'uploads'))
    const manifest = {
      app: 'lol-civil-war-stats-desktop',
      format: 1,
      created_at: new Date().toISOString(),
      db_bytes: fs.statSync(path.join(stage, 'civilwar.db')).size,
      screenshots_count: countFiles(path.join(stage, 'screenshots')),
      uploads_count: countFiles(path.join(stage, 'uploads'))
    }
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
    const entries = ['manifest.json', 'civilwar.db']
    for (const n of ['users.json', 'secret.key', 'screenshots', 'uploads']) if (exists(path.join(stage, n))) entries.push(n)
    await tar.c({ gzip: true, cwd: stage, file: outFile, portable: true, preservePaths: false }, entries)
    return { file: outFile, bytes: fs.statSync(outFile).size, manifest }
  } finally {
    remove(stage)
  }
}

function safeEntry(p) {
  const rel = String(p || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) return null
  const top = rel.split('/')[0]
  if (!['civilwar.db', 'users.json', 'secret.key', 'manifest.json', 'screenshots', 'uploads'].includes(top)) return null
  return rel
}

function replaceDir(src, dest, tag) {
  if (!exists(src)) return
  const bak = `${dest}.restore-bak-${tag}`
  if (exists(dest)) fs.renameSync(dest, bak)
  try {
    fs.cpSync(src, dest, { recursive: true, force: true })
    if (exists(bak)) remove(bak)
  } catch (e) {
    if (exists(dest)) remove(dest)
    if (exists(bak)) fs.renameSync(bak, dest)
    throw e
  }
}

async function restoreDesktopBackup({ archiveFile, dataDir, shotDir, db }) {
  const tag = stamp()
  const stage = fs.mkdtempSync(path.join(dataDir, '.restore-'))
  try {
    await tar.x({
      file: archiveFile,
      cwd: stage,
      strict: true,
      preservePaths: false,
      filter: (p, entry) => {
        if (!safeEntry(p)) return false
        if (entry && (entry.type === 'SymbolicLink' || entry.type === 'Link')) return false
        return true
      }
    })
    const dbStage = path.join(stage, 'civilwar.db')
    if (!exists(dbStage)) throw new Error('备份里没有 civilwar.db')
    const buf = fs.readFileSync(dbStage)
    if (buf.length < 100 || buf.slice(0, 15).toString('latin1') !== 'SQLite format 3') {
      throw new Error('备份里的数据库不是有效 SQLite 文件')
    }
    const auto = path.join(dataDir, `civilwar-before-restore-${tag}.tar.gz`)
    await createDesktopBackup({ dataDir, shotDir, db, outFile: auto })

    replaceDir(path.join(stage, 'screenshots'), shotDir, tag)
    replaceDir(path.join(stage, 'uploads'), path.join(dataDir, 'uploads'), tag)
    if (exists(path.join(stage, 'users.json'))) copy(path.join(stage, 'users.json'), path.join(dataDir, 'users.json'))
    if (exists(path.join(stage, 'secret.key'))) copy(path.join(stage, 'secret.key'), path.join(dataDir, 'secret.key'))
    db.replaceDbFromBuffer(buf)
    return { ok: true, autoBackup: auto }
  } finally {
    remove(stage)
  }
}

module.exports = { createDesktopBackup, restoreDesktopBackup, stamp }
