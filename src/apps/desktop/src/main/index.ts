import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import { join } from 'node:path'
import type { AppInfo, LlmMode } from '@core'
import { closeDatabase, databaseTarget, initDatabase, registerDbIpc } from './db/service'
import { clearEntries, isEnabled, listEntries, setEnabled, subscribe } from './db/sqlLog'
import { emit, registerInvoke, registerSend } from './ipc'
import { startMatching, stopMatching } from './matching/engine'

const isMac = process.platform === 'darwin'

// 影响 userData 路径，必须在 ready 之前定下来，否则数据库会落到包名目录里
app.setName('jobpilot')

/** 截图脚本用：离屏渲染、不弹窗，否则无头环境里抓不到画面 */
const captureMode = process.env.JOBPILOT_CAPTURE === '1'

type ThemeMode = 'system' | 'light' | 'dark'

/** 窗口底色须与渲染层的 --bg 对齐，否则窗口拉伸时会露出不匹配的边 */
const CHROME = {
  dark: { bg: '#0b0b0c', symbol: '#8b8b93' },
  light: { bg: '#f5f5f7', symbol: '#5b5b69' }
} as const

const isThemeMode = (v: unknown): v is ThemeMode =>
  v === 'system' || v === 'light' || v === 'dark'

let mainWin: BrowserWindow | null = null
let authWin: BrowserWindow | null = null
/** 内置服务的本地登录态：认证窗给出结果后由主进程维护 */
let builtInSignedIn = false
let signedInAccount = ''

/** 按当前生效的明暗刷新窗口底色与（Windows）标题栏按钮配色 */
function paintChrome(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const { bg, symbol } = CHROME[tone]
  win.setBackgroundColor(bg)
  if (!isMac && win !== authWin) {
    // 自绘标题栏的窗口按钮不吃 CSS，只能从主进程改；无边框认证窗没有这组按钮
    win.setTitleBarOverlay({ color: bg, symbolColor: symbol, height: 44 })
  }
}

function createWindow(): BrowserWindow {
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'

  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 660,
    show: false,
    backgroundColor: CHROME[tone].bg,
    // macOS 内嵌红绿灯，Windows 用自绘标题栏，两端都保留桌面观感
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: {
            color: CHROME[tone].bg,
            symbolColor: CHROME[tone].symbol,
            height: 44
          }
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: captureMode
    }
  })

  // 离屏截图模式也不弹窗，由截图脚本自行 capturePage
  // 外链一律交给系统浏览器，不在应用内开新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 引导是否出现完全由渲染层按 URL 参数决定；截图脚本带 capture 参数时不看引导
  const suffix = captureMode ? '?capture=1' : ''
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL.replace(/\/$/, '')}/${suffix}`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      ...(captureMode ? { query: { capture: '1' } } : {})
    })
  }
  win.once('ready-to-show', () => showMainWindow())
  return win
}

/** 显示主窗口；重复调用不会叠出第二个窗口，截图模式不弹窗 */
function showMainWindow(): void {
  if (captureMode) return
  const win = mainWin && !mainWin.isDestroyed() ? mainWin : createWindow()
  mainWin = win
  if (!win.isVisible()) win.show()
  win.focus()
}

/**
 * 在目标显示器的可视区里居中。
 *
 * BrowserWindow 的 center: true 在多显示器 + 菜单栏的机器上会把窗口推到
 * 可视区上沿（y 只按整屏算，没扣掉菜单栏与 Dock），所以这里自己按 workArea 算。
 */
function centerOnWorkArea(win: BrowserWindow, ref?: BrowserWindow | null): void {
  if (win.isDestroyed()) return
  const display =
    ref && !ref.isDestroyed()
      ? screen.getDisplayMatching(ref.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const area = display.workArea
  const [width, height] = win.getSize()
  win.setPosition(
    Math.round(area.x + (area.width - width) / 2),
    Math.round(area.y + (area.height - height) / 2)
  )
}

/** 无边框认证窗口：账号密码登录 / 注册 / 跳过 */
function createAuthWindow(): void {
  if (authWin && !authWin.isDestroyed()) {
    authWin.focus()
    return
  }
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const win = new BrowserWindow({
    width: 840,
    height: 560,
    resizable: false,
    maximizable: false,
    minimizable: false,
    frame: false,
    show: false,
    backgroundColor: CHROME[tone].bg,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  authWin = win
  win.once('closed', () => {
    if (authWin === win) authWin = null
  })
  // 先定位再显示，避免出现「先弹在偏上位置再跳到中间」的闪动
  win.once('ready-to-show', () => {
    centerOnWorkArea(win, mainWin)
    win.show()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    const base = process.env.ELECTRON_RENDERER_URL.replace(/\/$/, '')
    void win.loadURL(`${base}/login.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/login.html'))
  }
}

/** 登录、注册、不登录自己配置共用同一条结束路径：关窗并把选择推给主界面引导 */
function finishAuth(mode: LlmMode, account = ''): void {
  builtInSignedIn = mode === 'built-in'
  signedInAccount = builtInSignedIn ? account : ''
  const win = authWin
  authWin = null
  if (win && !win.isDestroyed()) win.close()
  if (mainWin && !mainWin.isDestroyed()) {
    emit(mainWin.webContents, 'auth:done', { mode, account: signedInAccount })
  }
}

let sqlLogWin: BrowserWindow | null = null

/** SQL 日志窗口单例：已开着就聚焦，避免开一堆重复窗口 */
function createSqlLogWindow(): void {
  // 开发期调试工具，安装后的版本不开这个窗口
  if (app.isPackaged) return
  if (sqlLogWin && !sqlLogWin.isDestroyed()) {
    sqlLogWin.focus()
    return
  }
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const win = new BrowserWindow({
    width: 960,
    height: 640,
    minWidth: 640,
    minHeight: 420,
    title: 'SQL 日志',
    show: false,
    backgroundColor: CHROME[tone].bg,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: {
            color: CHROME[tone].bg,
            symbolColor: CHROME[tone].symbol,
            height: 44
          }
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  sqlLogWin = win
  const unsubscribe = subscribe(win.webContents)
  win.once('closed', () => {
    unsubscribe()
    sqlLogWin = null
  })
  win.on('ready-to-show', () => win.show())

  if (process.env.ELECTRON_RENDERER_URL) {
    const base = process.env.ELECTRON_RENDERER_URL.replace(/\/$/, '')
    void win.loadURL(`${base}/sqllog.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/sqllog.html'))
  }
}

/** 所有 IPC 通道都在这里注册，渲染层只认 main/ipc 暴露的契约 */
function registerIpc(): void {
  registerDbIpc()

  registerInvoke('auth:status', () => ({
    signedIn: builtInSignedIn,
    account: signedInAccount
  }))
  registerSend('auth:open', () => createAuthWindow())
  // 账号服务尚未接入：渲染层已完成表单校验，这里只负责关窗并回推用户选择
  registerSend('auth:login', (_e, { account }) => finishAuth('built-in', account))
  registerSend('auth:register', (_e, { account }) => finishAuth('built-in', account))
  registerSend('auth:use-custom', () => finishAuth('custom'))

  registerSend('sql-log:open', () => createSqlLogWindow())
  registerInvoke('sql-log:list', () => listEntries())
  registerInvoke('sql-log:status', () => ({ enabled: isEnabled(), count: listEntries().length }))
  registerInvoke('sql-log:clear', () => {
    clearEntries()
    return listEntries()
  })
  registerInvoke('sql-log:set-enabled', (_e, value) => {
    if (typeof value === 'boolean') setEnabled(value)
    return isEnabled()
  })

  registerInvoke('app:info', (): AppInfo => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    dataDir: app.getPath('userData'),
    dbFile: databaseTarget().file
  }))

  /**
   * 渲染层把「用户选择」而不是「解析结果」送过来：
   * mode=system 时交给 Electron 跟随系统，prefers-color-scheme 才会继续反映 OS 变化。
   */
  registerSend('theme:set-mode', (event, mode) => {
    if (!isThemeMode(mode)) return
    nativeTheme.themeSource = mode
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) paintChrome(win)
  })
}

// 跟随系统时，OS 切换明暗要同步窗口底色
nativeTheme.on('updated', () => {
  for (const win of BrowserWindow.getAllWindows()) paintChrome(win)
})

void app.whenReady().then(() => {
  // 数据库先就绪：窗口一打开就要渲染数据，晚于 createWindow 会闪一帧空列表
  const dbHandle = initDatabase()
  registerIpc()
  startMatching(dbHandle)

  // 默认直接进主界面，认证窗只在引导里选「内置」时按需打开
  mainWin = createWindow()

  app.on('activate', () => {
    if (authWin && !authWin.isDestroyed()) {
      authWin.focus()
    } else if (mainWin && !mainWin.isDestroyed()) {
      showMainWindow()
    } else if (BrowserWindow.getAllWindows().length === 0) {
      mainWin = createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})

app.on('will-quit', () => {
  stopMatching()
  closeDatabase()
})
