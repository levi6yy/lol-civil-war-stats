const { contextBridge, ipcRenderer, webUtils } = require('electron')

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload)

contextBridge.exposeInMainWorld('api', {
  // OCR
  recognize: (paths) => invoke('ocr:recognize', paths),
  parseMatch: (payload) => invoke('parse:match', payload),
  parseText: (payload) => invoke('text:parse', payload),
  matchAvatars: (payload) => invoke('avatar:match', payload),

  // 拖拽文件的真实路径（Electron 32+ 已移除 File.path）
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch (e) {
      return ''
    }
  },

  // 文件/图片
  pickImages: () => invoke('dialog:pick-images'),
  readClipboardImage: () => invoke('clipboard:read-image'),
  importImages: (paths) => invoke('files:import', paths),
  revealScreenshot: (p) => invoke('files:reveal', p),
  readImageDataUrl: (p) => invoke('files:data-url', p),

  // 数据库（统一入口）
  db: (action, payload) => invoke('db:call', { action, payload }),

  // 导出/备份
  exportCsv: (payload) => invoke('export:csv', payload),
  backupDb: () => invoke('data:backup'),
  restoreDb: () => invoke('data:restore'),

  // 环境
  appInfo: () => invoke('app:info'),
  openDataDir: () => invoke('app:open-data-dir')
})
