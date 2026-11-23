import { NavLink, Outlet } from 'react-router-dom'
import { Download, FileScan, FileText, History, LayoutDashboard, ScanLine, Settings, Sparkles, Table2, type LucideIcon } from 'lucide-react'
import { useActiveAI, useJobs } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { DeveloperShortcut } from '@/features/settings/DeveloperSettings'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
}

const SECTIONS: { title?: string; items: NavItem[] }[] = [
  { items: [{ to: '/', label: 'Overview', icon: LayoutDashboard, end: true }] },
  {
    title: 'Intelligent Notes',
    items: [
      { to: '/notes', label: 'Documents', icon: FileText },
      { to: '/convert', label: 'Convert a scan', icon: FileScan }
    ]
  },
  { title: 'Data Extraction', items: [{ to: '/extraction', label: 'Projects', icon: Table2 }] },
  {
    title: 'Management',
    items: [
      { to: '/history', label: 'Processing History', icon: History },
      { to: '/exports', label: 'Exports', icon: Download }
    ]
  }
]

function SidebarLink({ item, badge }: { item: NavItem; badge?: number }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
          isActive ? 'bg-primary text-white shadow-sm' : 'text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground'
        )
      }
    >
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{item.label}</span>
      {badge ? (
        <span className="ml-auto rounded-full bg-white/15 px-1.5 text-[11px] leading-5 tabular-nums text-white">{badge}</span>
      ) : null}
    </NavLink>
  )
}

/** Application frame: persistent sidebar on the left, the current screen on the right. */
export function AppLayout() {
  const jobs = useJobs()
  const activeJobs = jobs.data?.filter((job) => job.status === 'queued' || job.status === 'processing').length ?? 0
  const ai = useActiveAI()

  return (
    <div className="flex h-full">
      <aside className="flex w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground max-[1100px]:w-48">
        <div className="flex items-center gap-2.5 px-4 pt-5 pb-4">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-white">
            <ScanLine className="size-4.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight">Scantra AI</div>
            <div className="text-[10.5px] text-sidebar-muted">Intelligent document processing</div>
          </div>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-2">
          {SECTIONS.map((section, index) => (
            <div key={index} className="space-y-0.5">
              {section.title && (
                <div className="px-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-sidebar-muted/80 uppercase">{section.title}</div>
              )}
              {section.items.map((item) => (
                <SidebarLink key={item.to} item={item} badge={item.to === '/history' ? activeJobs : undefined} />
              ))}
            </div>
          ))}
        </nav>

        <div className="space-y-1.5 border-t border-sidebar-border p-2.5">
          <NavLink
            to="/settings/ai"
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors hover:bg-sidebar-accent"
            title={ai ? `${ai.providerLabel} · ${ai.model}` : 'Configure an AI provider'}
          >
            <Sparkles className={cn('size-3.5 shrink-0', ai ? 'text-emerald-400' : 'text-amber-400')} />
            <span className="min-w-0 truncate text-sidebar-muted">{ai ? ai.model : 'AI not configured'}</span>
          </NavLink>
          <SidebarLink item={{ to: '/settings', label: 'Settings', icon: Settings }} />
        </div>
      </aside>
      <main className="min-w-0 flex-1 bg-background">
        <Outlet />
      </main>
      <DeveloperShortcut />
    </div>
  )
}
