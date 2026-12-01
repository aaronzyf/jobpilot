/**
 * 匹配打分的模型标识与语义判定。
 *
 * 两种算法并存：本地启发式做初筛（零成本、只看结构化字段），
 * 过了初筛的才交给服务端模型精算（能读懂简历正文与求职者的自然语言说明）。
 * 分数落在同一张表里，所以必须能在事后分清某一条是谁算的——
 * 否则用户看到一个 70 分，无法判断该不该信。
 */

/** 本地启发式的模型 id，写进 `job_scores.model` */
export const LOCAL_MATCH_MODEL = 'heuristic-v1'

export function isLocalMatchModel(model: string): boolean {
  return model === '' || model === LOCAL_MATCH_MODEL
}
