import { app } from 'electron'
import { localHandle } from '..'
import { deviceId } from './session'

/**
 * 调用自建服务端时的公共请求头。
 *
 * 简历上传与匹配分析分属两个模块，但对服务端来说是同一个客户端：
 * 设备号用于会话审计、版本与平台用于排查线上问题、时区与语言决定
 * 服务端返回的文案语言。两边各自拼一份迟早会漂移，所以放在这里。
 *
 * `Accept` 由调用方给：上传是 multipart，响应仍是 JSON，但显式写清楚
 * 比依赖服务端默认更安全。
 */
export function clientHeaders(token: string, accept = 'application/json'): Record<string, string> {
  const handle = localHandle()
  return {
    Accept: accept,
    Authorization: `Bearer ${token}`,
    'X-Device-Id': deviceId(handle),
    'X-Client-Version': app.getVersion(),
    'X-Client-Platform': `${process.platform}-${process.arch}`,
    'X-Client-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Shanghai',
    'Accept-Language': 'zh-CN'
  }
}
