import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { appVersion } from './scripts/app-version'

/** 领域包以源码形式被引用，避免额外的构建步骤 */
const coreSrc = resolve(process.cwd(), '../../packages/core/src')

/**
 * 是否把这个构建做成「带测试面板」的版本。
 *
 * 判定不只看 command：交付验证常用生产构建，那时仍可能要开面板，
 * 所以留了 `JOBPILOT_TESTLAB=1` 手动打开。**正式打包不要设它**。
 */
const forcedTestLab = process.env.JOBPILOT_TESTLAB === '1'

export default defineConfig(({ command }) => {
  /**
   * 测试面板（独立窗口、一堆模拟操作的按钮）整体不进正式包：
   * - 渲染层与 preload 是独立入口，开关关闭时**根本不加入构建输入**，
   *   `out/` 里不会有这两个 html / js；
   * - 主进程对 `main/testlab/` 的引用包在 `if (__TESTLAB__) { ... }` 里，
   *   define 成 false 之后 Rollup 会把整块连同动态 import 一起消除。
   */
  const testLab = command === 'serve' || forcedTestLab
  const define = { __TESTLAB__: JSON.stringify(testLab) }

  return {
    main: {
      define,
      plugins: [externalizeDepsPlugin()],
      resolve: { alias: { '@core': coreSrc } }
    },
    preload: {
      define,
      plugins: [externalizeDepsPlugin()],
      resolve: { alias: { '@core': coreSrc } },
      // 显式给 input 会覆盖默认的单入口，所以开关打开时要把产品那份一并列出
      ...(testLab
        ? {
            build: {
              rollupOptions: {
                input: {
                  index: resolve(process.cwd(), 'src/preload/index.ts'),
                  testlab: resolve(process.cwd(), 'src/preload/testlab.ts')
                }
              }
            }
          }
        : {})
    },
    renderer: {
      define,
      // 额外入口给 SQL 日志窗口与测试面板用，与主界面共用 preload 和样式令牌
      build: {
        rollupOptions: {
          input: {
            main: resolve(process.cwd(), 'src/renderer/index.html'),
            sqllog: resolve(process.cwd(), 'src/renderer/sqllog.html'),
            ...(testLab ? { testlab: resolve(process.cwd(), 'src/renderer/testlab.html') } : {})
          }
        }
      },
      // 末位放构建钩子：dev 启动与 build 时把 package.json 的版本同步到生成文件
      plugins: [react(), tailwindcss(), appVersion()],
      resolve: {
        alias: {
          '@': resolve(process.cwd(), 'src/renderer/src'),
          '@core': coreSrc
        }
      }
    }
  }
})
