import type { KeyboardEvent } from 'react'

/**
 * 整行可点的表格行，键盘也能进。
 *
 * `<tr onClick>` 只有鼠标能打开：Tab 到不了，回车也没反应。行不能改成
 * button——那会拆掉表格的行列语义，读屏软件就数不出行数与表头关联——
 * 所以补 tabIndex 与显式的 Enter / 空格处理。
 *
 * 不设 `role="button"`：那会把「行」的语义一起顶掉，得不偿失。
 * 选中态用 `aria-selected` 播报，行本身仍由表格语义归位。
 */
export function rowActivation(active: boolean, activate: () => void) {
  return {
    tabIndex: 0,
    'aria-selected': active,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      activate()
    }
  }
}

/**
 * 行聚焦时的可见提示。
 *
 * 用单元格背景而不是 ring / outline：表格是 `border-collapse: collapse`，
 * 行上的 box-shadow 与 outline 会被合并的边框吃掉，实测看不见。
 * 背景色画在 td 上一定生效，也就一定看得见。
 */
export const ROW_FOCUS = 'focus-visible:outline-none [&:focus-visible>td]:bg-accent/[0.13]'
