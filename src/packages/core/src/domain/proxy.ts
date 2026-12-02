/**
 * 网络代理配置。
 *
 * 代理是设备级偏好，不进业务数据库、不随存储模式切换上云。
 * 一个用户可以存多条，再按用途挑一条挂上去——抓取走一个、模型走另一个，
 * 互不干扰。「没选」表示这条链路直连，与「选了一个连不通的」是两种状态。
 */

/** 出网用途。新增用途时只需在这里加一项并在分配 UI 里出现 */
export type ProxyPurpose = 'crawl' | 'model' | 'service'

export const PROXY_PURPOSES: ProxyPurpose[] = ['crawl', 'model', 'service']

/** 界面拿到的配置：密码不回传，只有「设过没有」 */
export type ProxyConfig = {
  id: string
  name: string
  /** 完整的 http:// 或 https:// 代理地址，可带端口 */
  url: string
  username: string
  hasPassword: boolean
}

/** 界面提交的配置。密码留空表示沿用旧值（编辑时）或不设（新建时） */
export type ProxyConfigInput = {
  id: string
  name: string
  url: string
  username: string
  password?: string
}

export type ProxySettings = {
  proxies: ProxyConfig[]
  /** 每个用途选中的代理 id；null 表示该用途直连 */
  assignments: Record<ProxyPurpose, string | null>
}

export type ProxySettingsPatch = {
  proxies: ProxyConfigInput[]
  assignments: Record<ProxyPurpose, string | null>
}

/** 连通性探测结果。status=0 表示根本没拿到响应 */
export type ProxyProbeResult = {
  ok: boolean
  status: number
  latencyMs: number
  message?: string
}
