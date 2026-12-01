import { useEffect, useState } from 'react'
import { AuthDialog } from '@/components/auth/AuthDialog'
import { CandidateEditorDialog } from '@/components/candidates/CandidateEditorDialog'
import { Onboarding } from '@/components/onboarding/Onboarding'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { ShortcutsDialog } from '@/components/layout/ShortcutsDialog'
import { Sidebar } from '@/components/layout/Sidebar'
import { StatusBar } from '@/components/layout/StatusBar'
import { Toasts } from '@/components/layout/Toasts'
import { Topbar } from '@/components/layout/Topbar'
import { I18nProvider } from '@/i18n'
import { DisplayProvider } from '@/lib/display'
import { navItems } from '@/lib/nav'
import { AppProvider, useApp } from '@/lib/store'
import { ThemeProvider } from '@/lib/theme'
import { Account } from '@/pages/Account'
import { Applications } from '@/pages/Applications'
import { Candidates } from '@/pages/Candidates'
import { Dashboard } from '@/pages/Dashboard'
import { Interviews } from '@/pages/Interviews'
import { Jobs } from '@/pages/Jobs'
import { Membership } from '@/pages/Membership'
import { Messages } from '@/pages/Messages'
import { Settings } from '@/pages/Settings'

/** 侧栏齿轮按钮触发的配置弹窗，与当前页面无关 */
function CandidateConfigDialog() {
  const { focusCandidateId, focusCandidateSection, clearFocusCandidate, candidates } = useApp()
  const candidate = candidates.find((c) => c.id === focusCandidateId)
  if (!candidate) return null
  return (
    <CandidateEditorDialog
      key={candidate.id}
      candidate={candidate}
      open
      onClose={clearFocusCandidate}
      initialSection={(focusCandidateSection as 'profile' | 'delivery') ?? undefined}
    />
  )
}

function Shell() {
  const { page, go, paletteOpen, setPaletteOpen } = useApp()
  const [helpOpen, setHelpOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(!paletteOpen)
        return
      }
      // ⌘/ 与 ? 都开这份说明：前者是常见约定，后者在中文键盘上更好按
      if (mod && (e.key === '/' || e.key === '?')) {
        e.preventDefault()
        setHelpOpen((prev) => !prev)
        return
      }
      // 序号跟着导航表走：导航项增减时这里不用改，没对上号的数字键也不吞掉
      if (mod && /^[1-9]$/.test(e.key)) {
        const item = navItems[Number(e.key) - 1]
        if (item) {
          e.preventDefault()
          go(item.key)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, paletteOpen, setPaletteOpen])

  const Page = {
    dashboard: Dashboard,
    jobs: Jobs,
    applications: Applications,
    messages: Messages,
    interviews: Interviews,
    candidates: Candidates,
    settings: Settings,
    account: Account,
    membership: Membership
  }[page]

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar />
          <main className="min-h-0 flex-1 overflow-hidden">
            <div key={page} className="anim-fade h-full min-h-0">
              <Page />
            </div>
          </main>
        </div>
      </div>
      {/* 登录是主界面里的浮层，不再是独立窗口 */}
      <AuthDialog />
      <ShortcutsDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      {/* 状态栏在内容区之外，滚动区域自然停在它上方，不会压住最后一行 */}
      <StatusBar />
      <CommandPalette />
      <Toasts />
      <CandidateConfigDialog />
      <Onboarding />
    </div>
  )
}

export default function App() {
  return (
    <DisplayProvider>
      <ThemeProvider>
        <I18nProvider>
          <AppProvider>
            <Shell />
          </AppProvider>
        </I18nProvider>
      </ThemeProvider>
    </DisplayProvider>
  )
}
