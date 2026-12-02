/** 渠道外部连接的读模型。令牌本身绝不进这里，界面只知道「连没连」。 */

export interface SourceConnectionStatus {
  sourceId: string
  connected: boolean
  /** 已连接时显示档位或令牌前缀，不显示令牌原文 */
  detail: string
  connectedAt?: number
}

export type SourceConnectCode =
  | 'ok'
  | 'unsupported'
  | 'invalid_code'
  | 'pending'
  | 'denied'
  | 'expired'
  | 'consumed'
  | 'not_found'
  | 'rate_limited'
  | 'network'

export interface SourceConnectResult {
  ok: boolean
  code: SourceConnectCode
  status: SourceConnectionStatus
  /** 只放站点返回的通用原因，不放令牌 */
  message?: string
}
