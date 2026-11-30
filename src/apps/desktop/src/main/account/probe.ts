import { app } from 'electron'
import { login, logout, quota, register, status } from './service'
import { currentAccessToken, hasSession } from './tokens'

/**
 * 账号链路的开发期自检。
 *
 * 只在 `JOBPILOT_AUTH_PROBE=1` 时由 main/index 动态引入，正常启动不会加载。
 * 它跑的是真实代码路径：真打服务端、真写 safeStorage、真读额度，
 * 用来在没有界面操作的情况下确认「注册 → 静默续期 → 额度 → 登出」通。
 *
 * 分两次启动就是这个流程的两个阶段：
 * 第一次本机没有会话，走注册并保留登录；第二次进程重启，
 * 靠 safeStorage 里的 refresh 恢复身份——这正是文档验收的第一条。
 *
 * 之所以不做成单测：这条链路的价值在于跨进程边界的真实行为
 * （fetch 头、错误码、safeStorage、settings 落库），
 * 把这几层全 mock 掉之后测到的只剩自己写的玩具。
 */
export async function runAuthProbe(restored: Promise<void>): Promise<void> {
  const account = process.env.JOBPILOT_AUTH_ACCOUNT?.trim()
  const password = process.env.JOBPILOT_AUTH_PASSWORD ?? ''
  if (!account || password.length < 8) {
    console.log('[probe] 需要 JOBPILOT_AUTH_ACCOUNT 与至少 8 位的 JOBPILOT_AUTH_PASSWORD')
    app.quit()
    return
  }

  const say = (step: string, value: unknown): void => {
    console.log(`[probe] ${step} ${JSON.stringify(value)}`)
  }

  // 第一次启动：本机没有会话，注册一个并留下登录态，然后立刻退出。
  // 必须退出：不退出就无法证明下一次启动是靠磁盘上的 refresh 恢复的。
  if (!hasSession()) {
    const created = await register(account, password)
    say('register', created)
    if (!created.ok && created.code !== 'account_taken') {
      app.quit()
      return
    }
    const signedIn = created.ok ? created : await login(account, password)
    say('login', signedIn)
    app.quit()
    return
  }

  // 第二次启动：先等静默续期跑完，再看内存里有没有可用的 access token
  await restored
  say('restored', status())
  say('accessToken', currentAccessToken() ? 'present' : 'missing')
  say('quota', await quota())
  say('logout', await logout())
  say('after', status())

  app.quit()
}
