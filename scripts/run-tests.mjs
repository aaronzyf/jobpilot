/**
 * 测试执行器。
 *
 * 项目的 TS 是 ESM + `?raw` 导入（迁移 SQL 内联进主进程包），直接 `node --import tsx`
 * 会在 CJS/ESM 与 ?raw 上各卡一次。用 esbuild 打成一个临时 ESM 文件再执行，
 * 两个问题一起解决，顺带把 core 的目录导入也解析掉。
 */
import { build } from 'esbuild'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
// 允许指定别的入口，便于一次性脚本复用同一套 ?raw / ESM 处理
const entryArg = process.argv[2] ?? 'tests/source.test.ts'
const outfile = resolve(here, '../node_modules/.cache/jobpilot-tests.mjs')

/** 把 `import sql from './x.sql?raw'` 变成导入文件内容 */
const rawPlugin = {
  name: 'raw',
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')),
      namespace: 'raw'
    }))
    build.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({
      contents: await readFile(args.path, 'utf8'),
      loader: 'text'
    }))
  }
}

/**
 * Electron 的桩实现。
 *
 * 纯 node 里没有 electron 模块，但只要被测模块的依赖链上有一处 import 它，
 * 打包就会失败。桩成「什么都能调用、什么都返回自己」，让测试聚焦在业务逻辑上；
 * 真正的窗口行为仍由应用自己验证，这里不做模拟。
 */
const electronPlugin = {
  name: 'electron-stub',
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }))
    build.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
      loader: 'js',
      contents: `
const target = function () {}
const stub = new Proxy(target, {
  get: (_t, key) => (key === 'then' ? undefined : stub),
  apply: () => stub,
  construct: () => stub
})
export const app = stub
export const ipcMain = stub
export const ipcRenderer = stub
export const BrowserWindow = stub
export const nativeTheme = stub
export const shell = stub
export const dialog = stub
export const screen = stub
export const Menu = stub
export const Tray = stub
export const clipboard = stub
export const safeStorage = stub
export const webContents = stub
export default stub
`
    }))
  }
}

await mkdir(dirname(outfile), { recursive: true })
await build({
  entryPoints: [resolve(here, entryArg)],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // tsconfig 里 @core 指向 packages/core/src，esbuild 不认识 paths，这里补上
  alias: { '@core': resolve(here, '../src/packages/core/src/index.ts') },
  // 原生模块与 Electron 不打进包：前者的 .node 只能由 node 自己加载，
  // 后者在纯 node 环境里根本不存在
  external: ['better-sqlite3'],
  plugins: [rawPlugin, electronPlugin],
  logLevel: 'warning'
})

await import(pathToFileURL(outfile).href)
