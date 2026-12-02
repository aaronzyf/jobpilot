/**
 * 开发态 Dock / Cmd+Tab 的名称补丁。
 *
 * 开发时 electron-vite 启动的是 Electron 安装包自带的 Electron.app，
 * Dock 悬停名读的是这个 bundle 的 Info.plist，主进程的 app.setName()
 * 只能改 userData 路径与进程名，改不到它。正式打包时由产品名接管，
 * 这里只处理本机开发态。
 */
const fs = require('node:fs')
const path = require('node:path')

const APP_NAME = 'jobpilot'

if (process.platform !== 'darwin') {
  console.log('[patch-electron-name] 仅 macOS 需要，跳过')
  process.exit(0)
}

/** 从桌面应用目录向上找 electron 包，兼容 pnpm 提升后的位置 */
const electronPkg = require.resolve('electron/package.json', { paths: [path.join(__dirname, '..')] })
const plistPath = path.join(
  path.dirname(electronPkg),
  'dist',
  'Electron.app',
  'Contents',
  'Info.plist'
)

if (!fs.existsSync(plistPath)) {
  throw new Error(`[patch-electron-name] 找不到 Electron.app 的 Info.plist: ${plistPath}`)
}

/** 只替换展示名，不动 CFBundleIdentifier / CFBundleExecutable 等启动信息 */
function renameKey(plist, key) {
  const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`)
  if (!pattern.test(plist)) {
    throw new Error(`[patch-electron-name] Info.plist 缺少 ${key}`)
  }
  return plist.replace(pattern, `$1${APP_NAME}$2`)
}

const current = fs.readFileSync(plistPath, 'utf8')
const next = renameKey(renameKey(current, 'CFBundleDisplayName'), 'CFBundleName')
if (next === current) {
  console.log(`[patch-electron-name] 已是 ${APP_NAME}`)
  process.exit(0)
}

// pnpm 的 node_modules 文件可能是硬链接，直接覆写会污染共享 store；
// 写临时文件再原子替换，断开硬链接。
const temporary = `${plistPath}.jobpilot-${process.pid}.tmp`
fs.writeFileSync(temporary, next, { encoding: 'utf8', mode: fs.statSync(plistPath).mode })
fs.renameSync(temporary, plistPath)
console.log(`[patch-electron-name] Electron.app 显示名 → ${APP_NAME}`)
