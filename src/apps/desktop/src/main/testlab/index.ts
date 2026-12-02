import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme } from 'electron'
import { join } from 'node:path'
import { readState, runAction, type TestLabContext } from './actions'

/**
 * 测试面板。
 *
 * 一个独立窗口，上面是一堆「模拟一次真实操作」的按钮：抓一轮 V2EX、清空今天
 * 新增的岗位、入队几条解析、把某条标成失败、制造一份假简历分析……
 * 点完不用切回主窗口——动作写库后自增版本号，广播会把主界面推着刷新，
 * 这个面板自己的统计行也跟着变，这就是「看到效果」。
 *
 * **整体不进正式包**：主进程只在 `__TESTLAB__` 为真时动态 import 这个目录，
 * 渲染层入口（`testlab.html` / `testlab.tsx`）与专属 preload 也只在同一开关下
 * 才出现在构建输入里。关掉开关构建一次，`out/` 里搜不到这个目录的任何字节。
 *
 * 不挂在 `@core` 的 IPC 契约上：那张表是产品接口，调试工具不该在里面开口子。
 * 代价是这几个通道没有类型约束，收益是删掉这个目录时产品代码一行都不用改。
 */

let panelWin: BrowserWindow | null = null
let registered = false

const isMac = process.platform === 'darwin'

const CHROME = {
  dark: { bg: '#0b0b0c', symbol: '#8b8b93' },
  light: { bg: '#f5f5f7', symbol: '#5b5b69' }
} as const

function createPanel(): void {
  if (panelWin && !panelWin.isDestroyed()) {
    panelWin.focus()
    return
  }

  const tone = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  // 截图脚本用：离屏渲染，否则无头环境里抓不到画面
  const captureMode = process.env.JOBPILOT_CAPTURE === '1'
  const win = new BrowserWindow({
    width: 880,
    height: 800,
    minWidth: 620,
    minHeight: 480,
    title: '测试面板',
    show: false,
    // 主窗口可能比面板晚建，只在 ready-to-show 里抬一次会被后来的主窗口盖住
    alwaysOnTop: true,
    backgroundColor: CHROME[tone].bg,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: { color: CHROME[tone].bg, symbolColor: CHROME[tone].symbol, height: 44 }
        }),
    webPreferences: {
      // 专属 preload：只暴露 testlab 两个通道，不复用产品那份
      preload: join(__dirname, '../preload/testlab.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: captureMode
    }
  })
  panelWin = win
  win.on('closed', () => {
    panelWin = null
  })
  win.once('ready-to-show', () => {
    if (captureMode) return
    win.show()
    // 调试窗口常被主窗口和别的应用压住，弹出来放在最前面；关掉就恢复
    win.setAlwaysOnTop(true, 'screen-saver')
    win.moveTop()
    win.focus()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    const base = process.env.ELECTRON_RENDERER_URL.replace(/\/$/, '')
    void win.loadURL(`${base}/testlab.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/testlab.html'))
  }
}

/**
 * 挂上通道与快捷键。
 *
 * 在 `app.whenReady()` 之后调用：globalShortcut 与 BrowserWindow 都要求此时可用。
 * `JOBPILOT_TESTLAB=1` 时启动即打开，方便脚本化验证（否则只能按快捷键）。
 */
export function setupTestLab(ctx: TestLabContext): void {
  if (registered) return
  registered = true

  // 主窗口顶栏的入口：与快捷键走同一个 createPanel，已打开时只聚焦
  ipcMain.on('testlab:open', () => createPanel())

  ipcMain.handle('testlab:state', () => readState())
  ipcMain.handle('testlab:run', async (_e, action: unknown) => {
    const id = typeof action === 'string' ? action : ''
    if (!id) return { ok: false, message: '缺少动作 id' }
    try {
      return await runAction(id, ctx)
    } catch (error) {
      // 面板不该因为某个动作抛错而变成一块死界面：把原因原样回给它看
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

  // Cmd/Ctrl+Alt+T：避开常见的「重开标签页」，也不抢系统级快捷键
  globalShortcut.register('CommandOrControl+Alt+T', () => createPanel())
  app.on('will-quit', () => globalShortcut.unregisterAll())

  if (process.env.JOBPILOT_TESTLAB === '1') createPanel()

  console.log('[testlab] 测试面板已就绪，Cmd/Ctrl+Alt+T 打开')
}
