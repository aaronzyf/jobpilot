import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'

/** 界面文字档位。用根元素 zoom 实现整体放大，兼容项目里大量像素级字号 */
export type FontScale = 'small' | 'normal' | 'large' | 'x-large'

export const FONT_SCALES: FontScale[] = ['small', 'normal', 'large', 'x-large']

export const FONT_SCALE_VALUES: Record<FontScale, number> = {
  small: 0.9,
  normal: 1,
  large: 1.12,
  'x-large': 1.25
}

export const FONT_SCALE_STORAGE_KEY = 'jobpilot.fontScale'

function readScale(): FontScale {
  const saved = localStorage.getItem(FONT_SCALE_STORAGE_KEY)
  return FONT_SCALES.includes(saved as FontScale) ? (saved as FontScale) : 'normal'
}

/** 与 index.html 的首屏内联脚本保持一致 */
export function applyFontScale(scale: FontScale): void {
  document.documentElement.style.setProperty('zoom', String(FONT_SCALE_VALUES[scale]))
}

interface DisplayContextValue {
  fontScale: FontScale
  setFontScale: (scale: FontScale) => void
}

const DisplayContext = createContext<DisplayContextValue | null>(null)

export function DisplayProvider({ children }: { children: ReactNode }) {
  const [fontScale, setScaleState] = useState<FontScale>(readScale)

  useEffect(() => {
    applyFontScale(fontScale)
  }, [fontScale])

  const setFontScale = useCallback((next: FontScale) => {
    setScaleState(next)
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, next)
  }, [])

  const value = useMemo(() => ({ fontScale, setFontScale }), [fontScale, setFontScale])

  return <DisplayContext.Provider value={value}>{children}</DisplayContext.Provider>
}

export function useDisplay(): DisplayContextValue {
  const ctx = useContext(DisplayContext)
  if (!ctx) throw new Error('useDisplay 必须在 DisplayProvider 内使用')
  return ctx
}
