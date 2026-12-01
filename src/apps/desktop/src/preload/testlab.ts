import { contextBridge, ipcRenderer } from 'electron'
import type { TestLabStats } from '../main/testlab/store'

/**
 * 测试面板专用的 preload。
 *
 * 与产品那份分开，是因为它只在带测试面板的构建里存在：把两个调试通道塞进
 * `src/preload/index.ts`，正式包就得带着它们，而它们背后根本没有 handler。
 *
 * 只有两个方法：读统计、跑动作。面板不需要订阅数据变更——动作返回后自己
 * 再取一次统计就够，主窗口那边的刷新由主进程的广播负责。
 */
const api = {
  state: (): Promise<TestLabStats> => ipcRenderer.invoke('testlab:state'),
  run: (action: string): Promise<{ ok: boolean; message: string; detail?: string }> =>
    ipcRenderer.invoke('testlab:run', action)
}

export type TestLabApi = typeof api

contextBridge.exposeInMainWorld('testlab', api)
