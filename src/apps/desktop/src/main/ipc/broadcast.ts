import { BrowserWindow } from 'electron'
import { watchRevision } from '../data/revision'
import { emit } from './registry'

/**
 * 数据变化广播。
 *
 * 主进程里改数据的路径不止界面上的写操作：渠道采集、后台匹配、简历分析、
 * 岗位解析都在后台跑，跑完不通知等于界面永远停在上次读库那一刻。
 * 这里把 `bumpRevision` 的版本号推给所有窗口，渲染层收到后按自己的
 * 查询条件重读一次——换页、换筛选、换求职者都各读各的，不需要广播方知道。
 *
 * 只推版本号不推数据：同一轮采集可能改几十行、一次解析只改一行，
 * 对界面的含义都是「你手上那份过期了」。推数据反而要定义「推哪一页」，
 * 而这件事只有窗口自己知道。
 */
export function startDataBroadcast(): void {
  watchRevision((revision) => {
    for (const win of BrowserWindow.getAllWindows()) {
      emit(win.webContents, 'db:changed', { revision })
    }
  })
}
