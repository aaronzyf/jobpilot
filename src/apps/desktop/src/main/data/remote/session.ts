import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import type { DatabaseHandle } from '../local'
import { getSetting, setSetting } from '../local/repositories'
import { currentAccessToken } from '../../account/tokens'

/**
 * 云端连接参数。
 *
 * 这三样都是「本机怎么连服务端」，不是业务数据，所以存在本地库的 settings 里，
 * 切到云端存储也不会被搬走。
 *
 * 登录态尚未接入（见 TODO）：token 现在是 null，请求会拿到 401，
 * 界面提示「需要登录」。接入后只改 accessToken 这一处，其余不用动。
 */

const API_BASE_KEY = 'api_base_url'
const DEVICE_ID_KEY = 'device_id'

/** 与接口文档 §1 的环境表一致 */
export const PROD_API_BASE = 'https://api.jobpilot.app/v1'
/** 开发期的本机后端：`backend` 目录 `node dist/main` 默认监听这里 */
export const DEV_API_BASE = 'http://127.0.0.1:8787/v1'

/**
 * 没配过地址时用哪个。
 *
 * 打包产物只能连线上；开发时直接连本机后端，否则每次都要手填
 * `JOBPILOT_API_BASE`，忘了设就会撞上一个根本不存在的域名，
 * 登录、云端存储全部报「连不上服务器」，看起来像服务端挂了。
 */
function defaultBase(): string {
  return app.isPackaged ? PROD_API_BASE : DEV_API_BASE
}

export function apiBaseUrl(handle: DatabaseHandle): string {
  // 联调优先：截图脚本用它把地址指到本地 mock，不必改数据库
  const env = process.env.JOBPILOT_API_BASE?.trim()
  if (env) return env.replace(/\/+$/, '')
  const stored = getSetting<string>(handle, API_BASE_KEY)
  return (stored?.trim() || defaultBase()).replace(/\/+$/, '')
}

export function setApiBaseUrl(handle: DatabaseHandle, value: string): void {
  setSetting(handle, API_BASE_KEY, value.trim().replace(/\/+$/, ''))
}

/** 设备标识：首次用到时生成并落库，之后保持不变，服务端据此做会话审计 */
export function deviceId(handle: DatabaseHandle): string {
  const stored = getSetting<string>(handle, DEVICE_ID_KEY)
  if (stored && stored.length >= 8) return stored
  const created = randomUUID()
  setSetting(handle, DEVICE_ID_KEY, created)
  return created
}

/**
 * 访问令牌。
 *
 * 真正的令牌在 account/tokens：登录后写入内存，过期由它续期。
 * 这里只是位置沿用的转发，避免所有调用点都去认账号模块。
 *
 * 注意存在模块环：tokens 反过来要 localHandle 才能读写会话。
 * 两边都只在函数体里使用对方的导出，不在模块顶层解引用，CJS/ESM 都能拿到
 * 已完成初始化的绑定，不会读到 undefined。
 */
export function accessToken(): string | null {
  return currentAccessToken()
}

/**
 * 请求语言：现在只影响服务端错误文案与邮件语言。
 * 渲染层的语言是 localStorage 偏好，主进程读不到，接入账号服务时
 * 由登录响应或 settings 同步过来。
 */
export function clientLocale(): string {
  return 'zh-CN'
}
