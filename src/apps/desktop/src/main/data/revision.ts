/**
 * 数据版本号的观察者。
 *
 * 业务数据只有一个写入真相：`bumpRevision()`。所有会改变业务表的路径
 * ——界面上的写操作、渠道采集、后台匹配、简历分析与岗位解析——最终都会经过它，
 * 因此把「通知外界」挂在它身上，就不会漏掉哪条路径。
 *
 * 这里只做回调分发，不认识 Electron：主进程的广播实现（往哪些窗口发、
 * 发什么通道）在 `main/ipc/broadcast.ts` 里注册进来。这样仓储层不必 import
 * electron，也能被单独测试。
 */

type RevisionListener = (revision: number) => void

const listeners = new Set<RevisionListener>()

/** 订阅版本号变化，返回取消订阅函数 */
export function watchRevision(listener: RevisionListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * 广播一个新版本号。
 *
 * 在 `bumpRevision` 里同步调用，可能发生在事务内部：万一随后回滚，
 * 订阅方会多刷一次界面，但读到的仍是已提交的数据，不会显示错的东西。
 * 反过来（等提交后再发）需要在每个事务点手动补一次通知，漏一处就永远不刷新。
 */
export function notifyRevision(revision: number): void {
  for (const listener of listeners) {
    try {
      listener(revision)
    } catch (error) {
      // 一个订阅方抛错不该影响写操作本身，更不能让后面的订阅方收不到
      console.error('[revision] listener failed', error)
    }
  }
}
