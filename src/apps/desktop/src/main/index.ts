import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AppInfo, LlmMode } from '@core'
import * as account from './account/service'
import { closeStore, databaseTarget, initStore, localHandle, store } from './data'
import { startDataBroadcast } from './ipc/broadcast'
import { registerDataChannels } from './ipc/data-channels'
import { registerResumeChannels } from './ipc/resume-channels'
import { registerStorageChannels } from './ipc/storage-channels'
import { clearEntries, isEnabled, listEntries, setEnabled, subscribe } from './data/local/sqlLog'
import { emit, registerInvoke, registerSend } from './ipc'
import { backupDatabase, openDataDir, saveText } from './files'
import { recoverJobAnalyses } from './jobs/analyzer'
import { startMatching, stopMatching } from './matching/engine'
import { recoverInterruptedSources, syncSources } from './sources/sync'

const isMac = process.platform === 'darwin'

// 影响 userData 路径，必须在 ready 之前定下来，否则数据库会落到包名目录里
app.setName('jobpilot')

/** 截图脚本用：离屏渲染、不弹窗，否则无头环境里抓不到画面 */
const captureMode = process.env.JOBPILOT_CAPTURE === '1'

/**
 * 正常应用只允许一个实例。
 *
 * refresh token 是一次性的：两个进程同时拿同一枚去续期，后到的会被服务端
 * 判成重放并撤销整个令牌族（连 token_version 一起自增）。截图脚本是
 * captureMode，允许并存，但真实窗口必须挡住第二次启动，否则一次误开
 * 就会把用户踢下线。
 */
const hasSingleInstanceLock = captureMode || app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWin && !mainWin.isDestroyed()) showMainWindow()
  })
}

type ThemeMode = 'system' | 'light' | 'dark'

/** 窗口底色须与渲染层的 --bg 对齐，否则窗口拉伸时会露出不匹配的边 */
const CHROME = {
  dark: { bg: '#0b0b0c', symbol: '#8b8b93' },
  light: { bg: '#f5f5f7', symbol: '#5b5b69' }
} as const

const isThemeMode = (v: unknown): v is ThemeMode =>
  v === 'system' || v === 'light' || v === 'dark'

/**
 * 应用图标。
 *
 * 开发时跑的是 Electron 自己的 app bundle，图标要手动设；打包后由各平台的
 * 安装包元数据承担，那时这里返回的路径可能不存在，所以先探测再返回。
 * 图标由 `node scripts/make-icons.cjs` 从 resources/icon.svg 生成。
 */
function appIcon(): string | undefined {
  const file = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, file), join(process.resourcesPath, 'resources', file)]
    : [
        // 以入口文件定位，不从 app.getAppPath() 推——它返回的是 cwd，
        // 从 client 根目录启动和从 src/apps/desktop 启动会得到不同结果。
        // out/main → out → desktop → apps → src → client
        join(__dirname, '../../../../../resources', file),
        join(app.getAppPath(), 'resources', file),
        join(app.getAppPath(), '../../..', 'resources', file)
      ]
  return candidates.find((candidate) => existsSync(candidate))
}

let mainWin: BrowserWindow | null = null

/** 按当前生效的明暗刷新窗口底色与（Windows）标题栏按钮配色 */
function paintChrome(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const { bg, symbol } = CHROME[tone]
  win.setBackgroundColor(bg)
  if (!isMac) {
    // 自绘标题栏的窗口按钮不吃 CSS，只能从主进程改
    win.setTitleBarOverlay({ color: bg, symbolColor: symbol, height: 44 })
  }
}

/**
 * 创建主界面窗口。
 *
 * `secondary` 用于再开一个同样的窗口：这类窗口不接管 `mainWin`，
 * 否则关掉它之后 `activate` 会把已经销毁的引用当成主窗口。
 */
function createWindow(options: { secondary?: boolean } = {}): BrowserWindow {
  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'

  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 660,
    show: false,
    icon: appIcon(),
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
  win.once('ready-to-show', () => {
    if (options.secondary) {
      if (!captureMode) win.show()
    } else {
      showMainWindow()
    }
  })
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
 * 打开登录弹窗。
 *
 * 默认启动就进主界面，登录不再另开原生窗口：主进程只负责把「该显示了」
 * 这件事推给渲染层，由主界面在自己的层级里画一个浮层，样式与原先的认证窗一致。
 */
function showAuthDialog(): void {
  const win = mainWin && !mainWin.isDestroyed() ? mainWin : null
  if (!win) return
  if (!captureMode) {
    if (!win.isVisible()) win.show()
    win.focus()
  }
  emit(win.webContents, 'auth:show')
}

/**
 * 登录结束：把选择推给主界面，由它关掉浮层并推进引导 / 设置页。
 *
 * 登录态本身不在这里存——它归 account 模块管（令牌在 safeStorage、
 * 账号快照在本地 settings），主进程不再维护一份内存副本。
 */
function finishAuth(mode: LlmMode, account = ''): void {
  if (mainWin && !mainWin.isDestroyed()) {
    emit(mainWin.webContents, 'auth:done', { mode, account })
  }
}

/**
 * 登录态在「不涉及选择」的场景下变化：登出、改资料、验证邮箱、注销账号。
 *
 * 与 auth:done 分开推：那个事件表示用户做完了登录选择，会推进引导或切模式；
 * 这里只是身份信息变了，顶栏头像、设置页的已登录标记跟着刷就行。
 */
function broadcastAuth(): void {
  if (mainWin && !mainWin.isDestroyed()) {
    emit(mainWin.webContents, 'auth:changed', account.status())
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
    icon: appIcon(),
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
  // 广播先挂上：后面任何通道里的写操作都会自动带上通知
  startDataBroadcast()
  registerDataChannels()
  registerResumeChannels()
  registerStorageChannels()

  registerInvoke('auth:status', () => account.status())
  registerSend('auth:open', () => showAuthDialog())

  /**
   * 登录与注册现在真打服务端。
   *
   * 失败按 `AuthOutcome` 回给浮层由它定位到字段，不再走事件——
   * 同一次提交只有一个等待方，请求-响应比事件回推简单得多。
   */
  registerInvoke('auth:login', async (_e, payload) => {
    const outcome = await account.login(payload.account, payload.password)
    if (outcome.ok) finishAuth('built-in', outcome.status.account)
    return outcome
  })
  registerInvoke('auth:register', async (_e, payload) => {
    const outcome = await account.register(payload.account, payload.password)
    if (outcome.ok) finishAuth('built-in', outcome.status.account)
    return outcome
  })
  registerInvoke('auth:logout', async () => {
    const status = await account.logout()
    // 登出要单独广播：顶栏头像、设置页「已登录」都得跟着变，但不该推进引导
    broadcastAuth()
    return status
  })
  registerInvoke('auth:quota', () => account.quota())

  /**
   * 用户中心。
   *
   * 写操作都会改变登录态里的一部分（邮箱验证、会话数量），
   * 成功即广播一次，避免顶栏与页面各拿一份不一致的副本。
   */
  registerInvoke('account:me', () => account.me())
  registerInvoke('account:update', async (_e, payload) => {
    const result = await account.updateProfile(payload)
    if (result.ok) broadcastAuth()
    return result
  })
  registerInvoke('account:sessions', () => account.sessions())
  registerInvoke('account:revoke-session', (_e, payload) => account.revokeSession(payload.sid))
  registerInvoke('account:logout-all', async () => {
    const result = await account.logoutAll()
    if (result.ok) broadcastAuth()
    return result
  })
  registerInvoke('account:verify-email', async (_e, payload) => {
    const result = await account.verifyEmail(payload.code)
    if (result.ok) broadcastAuth()
    return result
  })
  registerInvoke('account:resend-email', () => account.resendEmail())
  registerInvoke('account:delete', async () => {
    const result = await account.deleteAccount()
    if (result.ok) broadcastAuth()
    return result
  })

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

  // 导出、备份、打开目录都只有主进程能做：渲染层没有绝对路径也没有写盘权限
  registerInvoke('file:save-text', (_e, payload) => saveText(payload.name, payload.content))
  registerInvoke('file:backup-db', () => backupDatabase())
  registerInvoke('shell:open-data-dir', () => openDataDir())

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
  // 开发时 dock 上是 Electron 的原子图标，换成自己的；打包后 .app 自带图标，不必再设
  if (isMac && !app.isPackaged) {
    const icon = appIcon()
    if (icon) app.dock?.setIcon(icon)
  }

  // 数据库先就绪：窗口一打开就要渲染数据，晚于 createWindow 会闪一帧空列表
  initStore()
  // 渠道注册表镜像进库：新渠道随代码上线后不必再改种子数据
  if (store().mode === 'local') {
    syncSources(localHandle())
    // 上次进程崩在抓取中途会留下 state=running，界面据此会一直显示「抓取中」
    recoverInterruptedSources(localHandle())
  }
  // 账号模块要读写会话（在本地库里），必须等库就绪；续期回调也在这里挂上
  account.initAccount()
  // 续期发现凭证重放会清会话，界面必须同步退回未登录，不能停在旧头像上
  account.setSessionInvalidatedHandler(broadcastAuth)
  registerIpc()
  startMatching()
  // 上次运行留下的排队 / 执行中任务，重启后接着跑，避免界面停在「解析中」
  recoverJobAnalyses()

  // 默认直接进主界面，登录浮层只在引导 / 设置里选「内置」时按需打开
  mainWin = createWindow()

  /**
   * 开发期的测试面板。
   *
   * 只在 `__TESTLAB__` 为真时动态加载：为 false 时 Rollup 会把这一整块连同
   * 对 `testlab/` 的引用一起消除，正式包里不存在这个窗口、这些通道和这些按钮。
   */
  if (__TESTLAB__) {
    void import('./testlab').then((m) =>
      m.setupTestLab({
        openSqlLog: createSqlLogWindow,
        openWindow: () => {
          createWindow({ secondary: true })
        }
      })
    )
  }

  // 静默续期不阻塞首屏：界面先用本地快照渲染「已登录」，令牌在后台换新
  const restored = account.restore()

  // 开发期自检：跑完注册/静默续期/额度/登出就退出，不创建常驻窗口
  if (process.env.JOBPILOT_AUTH_PROBE === '1') {
    void import('./account/probe').then((m) => m.runAuthProbe(restored))
  }

  app.on('activate', () => {
    if (mainWin && !mainWin.isDestroyed()) showMainWindow()
    else if (BrowserWindow.getAllWindows().length === 0) mainWin = createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})

app.on('will-quit', () => {
  stopMatching()
  closeStore()
})
