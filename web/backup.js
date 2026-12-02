// 完整备份/恢复：数据库 + 管理员账号 + 会话密钥 + 上传图片 + 历史截图
// 归档格式 .tar.gz，避免引入额外的 zip 依赖。
const fs = require('fs')
const path = require('path')
const os = require('os')
const tar = require('tar')

const DB_NAME = 'civilwar.db'
const USERS_NAME = 'users.json'
const SECRET_NAME = 'secret.key'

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

function copyTree(src, dest) {
  const st = fs.lstatSync(src)
  if (st.isDirectory()) {
    ensureDir(dest)
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      copyTree(path.join(src, entry.name), path.join(dest, entry.name))
    }
    return
  }
  // 目录软链接不跟随，避免 Windows junction / 链接造成递归环
  if (st.isSymbolicLink() && fs.statSync(src).isDirectory()) return
  ensureDir(path.dirname(dest))
  fs.copyFileSync(src, dest)
}

function copy(src, dest) {
  if (!exists(src)) return false
  try {
    copyTree(src, dest)
    return true
  } catch (e) {
    throw new Error(`复制 ${src} 失败：${e.message || e}`)
  }
}

function countFiles(dir) {
  if (!exists(dir)) return 0
  let n = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) n += countFiles(p)
    else if (entry.isFile()) n += 1
  }
  return n
}

function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function readJsonArray(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(v) ? v : []
  } catch (_) {
    return []
  }
}

async function createFullBackup({ dataDir, rootDir, db, outFile }) {
  if (!exists(path.join(dataDir, DB_NAME))) throw new Error('数据库文件不存在，无法备份')
  if (db && typeof db.save === 'function') db.save()
  ensureDir(path.dirname(outFile))
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-full-backup-'))
  try {
    copy(path.join(dataDir, DB_NAME), path.join(stage, DB_NAME))
    copy(path.join(dataDir, USERS_NAME), path.join(stage, USERS_NAME))
    copy(path.join(dataDir, SECRET_NAME), path.join(stage, SECRET_NAME))
    copy(path.join(dataDir, 'uploads'), path.join(stage, 'uploads'))
    copy(path.join(rootDir, 'shots'), path.join(stage, 'shots'))
    copy(path.join(dataDir, 'shots'), path.join(stage, 'data-shots'))

    const manifest = {
      app: 'lol-civil-war-stats',
      format: 1,
      created_at: new Date().toISOString(),
      db_bytes: fs.statSync(path.join(stage, DB_NAME)).size,
      users_count: readJsonArray(path.join(stage, USERS_NAME)).length,
      uploads_count: countFiles(path.join(stage, 'uploads')),
      shots_count: countFiles(path.join(stage, 'shots')) + countFiles(path.join(stage, 'data-shots')),
      includes: {
        database: true,
        users: exists(path.join(stage, USERS_NAME)),
        secret: exists(path.join(stage, SECRET_NAME)),
        uploads: exists(path.join(stage, 'uploads')),
        shots: exists(path.join(stage, 'shots')),
        data_shots: exists(path.join(stage, 'data-shots'))
      }
    }
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

    const entries = ['manifest.json', DB_NAME]
    for (const name of [USERS_NAME, SECRET_NAME, 'uploads', 'shots', 'data-shots']) {
      if (exists(path.join(stage, name))) entries.push(name)
    }
    await tar.c({ gzip: true, cwd: stage, file: outFile, portable: true, preservePaths: false }, entries)
    return { file: outFile, bytes: fs.statSync(outFile).size, manifest }
  } finally {
    remove(stage)
  }
}

function safeEntry(entryPath) {
  const rel = String(entryPath || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) return null
  const top = rel.split('/')[0]
  if (!['civilwar.db', 'users.json', 'secret.key', 'manifest.json', 'uploads', 'shots', 'data-shots'].includes(top)) return null
  return rel
}

async function extractArchive(archiveFile, stage) {
  await tar.x({
    file: archiveFile,
    cwd: stage,
    strict: true,
    preservePaths: false,
    filter: (entryPath, entry) => {
      const rel = safeEntry(entryPath)
      if (!rel) return false
      if (entry && (entry.type === 'SymbolicLink' || entry.type === 'Link')) return false
      return true
    }
  })
}

function replaceDir(src, dest, tag) {
  if (!exists(src)) return null
  const backup = `${dest}.restore-bak-${tag}`
  if (exists(dest)) fs.renameSync(dest, backup)
  try {
    copy(src, dest)
    if (exists(backup)) remove(backup)
    return null
  } catch (e) {
    if (exists(dest)) remove(dest)
    if (exists(backup)) fs.renameSync(backup, dest)
    throw e
  }
}

function replaceFile(src, dest, tag) {
  if (!exists(src)) return null
  const backup = `${dest}.restore-bak-${tag}`
  if (exists(dest)) fs.copyFileSync(dest, backup)
  fs.copyFileSync(src, dest)
  if (exists(backup)) fs.unlinkSync(backup)
  return null
}

async function restoreFullBackup({ archiveFile, dataDir, rootDir, db, auth }) {
  const tag = stamp()
  const stage = fs.mkdtempSync(path.join(dataDir, '.restore-'))
  try {
    await extractArchive(archiveFile, stage)
    const dbStage = path.join(stage, DB_NAME)
    const usersStage = path.join(stage, USERS_NAME)
    const secretStage = path.join(stage, SECRET_NAME)
    if (!exists(dbStage)) throw new Error('备份里没有 civilwar.db')
    const dbBuf = fs.readFileSync(dbStage)
    if (dbBuf.length < 100 || dbBuf.slice(0, 15).toString('latin1') !== 'SQLite format 3') {
      throw new Error('备份里的数据库不是有效的 SQLite 文件')
    }
    if (!exists(usersStage)) throw new Error('备份里没有 users.json，无法完整恢复管理员账号')
    let users = null
    try {
      users = JSON.parse(fs.readFileSync(usersStage, 'utf8'))
    } catch (_) {
      throw new Error('备份里的 users.json 不是合法 JSON')
    }
    if (!Array.isArray(users) || !users.length) throw new Error('备份里的管理员账号为空')

    // 恢复前先自动做一份当前完整备份，失败还能找回
    const autoBackup = path.join(dataDir, `civilwar-before-restore-${tag}.tar.gz`)
    await createFullBackup({ dataDir, rootDir, db, outFile: autoBackup })

    // 图片、账号、密钥、数据库
    replaceDir(path.join(stage, 'uploads'), path.join(dataDir, 'uploads'), tag)
    replaceDir(path.join(stage, 'shots'), path.join(rootDir, 'shots'), tag)
    replaceDir(path.join(stage, 'data-shots'), path.join(dataDir, 'shots'), tag)
    replaceFile(usersStage, path.join(dataDir, USERS_NAME), tag)
    if (exists(secretStage)) replaceFile(secretStage, path.join(dataDir, SECRET_NAME), tag)

    db.replaceDbFromBuffer(dbBuf)
    if (auth && typeof auth.reload === 'function') auth.reload()
    return {
      ok: true,
      autoBackup: path.basename(autoBackup),
      restored: {
        db_bytes: dbBuf.length,
        users: users.length,
        uploads: countFiles(path.join(dataDir, 'uploads')),
        shots: countFiles(path.join(rootDir, 'shots')) + countFiles(path.join(dataDir, 'shots'))
      }
    }
  } finally {
    remove(stage)
  }
}

module.exports = { createFullBackup, restoreFullBackup, stamp }
