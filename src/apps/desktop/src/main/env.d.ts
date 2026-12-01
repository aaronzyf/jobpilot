/**
 * 构建期宏：这个构建里带不带测试面板。
 *
 * 与 `import.meta.env.DEV` 分开，是因为「是不是开发构建」和「要不要带调试工具」
 * 不是同一件事：交付验证时用生产构建更接近真实行为，但那时仍可能需要面板。
 * 主进程所有对 `testlab/` 的引用都写在 `if (__TESTLAB__) { ... }` 里，
 * 值由 electron.vite.config 按环境注入；为 false 时 Rollup 整块消除，
 * `out/` 里不会留下这个目录的任何字节。
 */
declare const __TESTLAB__: boolean
