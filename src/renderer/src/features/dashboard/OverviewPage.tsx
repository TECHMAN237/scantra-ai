import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  ClipboardList,
  FileOutput,
  FilePlus2,
  FileText,
  FolderInput,
  KeyRound,
  Layers,
  Rows3,
  ScanLine,
  Table2,
  TableProperties,
  type LucideIcon
} from 'lucide-react'
import type { DashboardData, ModuleId } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { formatRelative } from '@/lib/utils'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Page, Skeleton } from '@/components/ui/primitives'
import { JobStatusBadge } from '@/components/status'
import { ImportDialog } from './ImportDialog'

const MODULE_LABELS: Record<ModuleId, string> = { notes: 'Notes', extraction: 'Data extraction' }
const MODULE_ICONS: Record<ModuleId, LucideIcon> = { notes: FileText, extraction: Table2 }

const STAT_TILES: { key: keyof DashboardData['stats']; label: string; icon: LucideIcon }[] = [
  { key: 'documents', label: 'Documents', icon: FileText },
  { key: 'pagesProcessed', label: 'Pages processed', icon: Layers },
  { key: 'pdfVersions', label: 'PDF versions', icon: FileOutput },
  { key: 'extractionProjects', label: 'Extraction projects', icon: Table2 },
  { key: 'formsProcessed', label: 'Forms processed', icon: ClipboardList },
  { key: 'records', label: 'Records', icon: Rows3 }
]

function QuickAction({ icon: Icon, title, description, onClick }: { icon: LucideIcon; title: string; description: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-card transition-colors hover:border-primary/40 hover:bg-muted/50"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
        <Icon className="size-4.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        <span className="mt-0.5 block text-[13px] text-muted-foreground">{description}</span>
      </span>
    </button>
  )
}

function AIBanner() {
  const navigate = useNavigate()
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3">
      <KeyRound className="size-4 shrink-0 text-warning" />
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="font-medium text-foreground">An API key is needed before pages and forms can be processed</p>
        <p className="text-muted-foreground">Add a Google Gemini or OpenAI key and choose a model. You can still create documents and import files in the meantime.</p>
      </div>
      <Button size="sm" variant="primary" onClick={() => navigate('/settings/ai')}>
        Configure AI
      </Button>
    </div>
  )
}

function LoadingView() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3">
        {STAT_TILES.map((tile) => (
          <Skeleton key={tile.key} className="h-24 rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
      <Skeleton className="h-56 rounded-xl" />
    </div>
  )
}

export function OverviewPage() {
  const navigate = useNavigate()
  const [importOpen, setImportOpen] = useState(false)
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: () => api('dashboard.get') })
  const data = dashboard.data

  const newDocument = () => navigate('/notes?new=1')
  const newProject = () => navigate('/extraction?new=1')

  const isEmpty =
    !!data && Object.values(data.stats).every((value) => value === 0) && data.recent.length === 0 && data.recentJobs.length === 0

  return (
    <Page title="Overview" description="Your documents, extraction projects and recent processing at a glance.">
      <div className="mx-auto max-w-6xl space-y-6">
        {dashboard.isLoading ? (
          <LoadingView />
        ) : dashboard.error || !data ? (
          <div className="-m-6">
            <ErrorState message={errorMessage(dashboard.error)} onRetry={() => void dashboard.refetch()} />
          </div>
        ) : (
          <>
            {!data.aiConfigured && <AIBanner />}

            {isEmpty ? (
              <Card>
                <EmptyState
                  icon={ScanLine}
                  title="Welcome to Scantra AI"
                  description="Turn handwritten notes into clean PDF documents, or paper forms into a structured dataset. Start by creating a document or a project, then import your scans."
                  action={
                    <>
                      <Button variant="primary" onClick={newDocument}>
                        <FilePlus2 />
                        New document
                      </Button>
                      <Button onClick={newProject}>
                        <TableProperties />
                        New data extraction project
                      </Button>
                    </>
                  }
                />
              </Card>
            ) : (
              <>
                <section aria-label="Statistics" className="grid grid-cols-3 gap-3 min-[1400px]:grid-cols-6">
                  {STAT_TILES.map(({ key, label, icon: Icon }) => (
                    <Card key={key} className="p-4">
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Icon className="size-4" />
                        <span className="truncate text-[13px]">{label}</span>
                      </div>
                      <div className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                        {data.stats[key].toLocaleString()}
                      </div>
                    </Card>
                  ))}
                </section>

                <section aria-label="Quick actions" className="grid grid-cols-3 gap-3">
                  <QuickAction icon={FilePlus2} title="New document" description="Turn handwritten pages into a clean PDF." onClick={newDocument} />
                  <QuickAction icon={TableProperties} title="New data extraction project" description="Turn paper forms into a dataset." onClick={newProject} />
                  <QuickAction icon={FolderInput} title="Import documents" description="Add scans to an existing document or project." onClick={() => setImportOpen(true)} />
                </section>

                <div className="grid grid-cols-1 gap-4 min-[1200px]:grid-cols-2">
                  <Card>
                    <CardHeader title="Recent projects" description="Documents and extraction projects you worked on last." />
                    {data.recent.length === 0 ? (
                      <p className="px-5 pb-5 text-[13px] text-muted-foreground">No documents or projects yet.</p>
                    ) : (
                      <ul className="px-2.5 pb-2.5">
                        {data.recent.map((item) => {
                          const Icon = MODULE_ICONS[item.module]
                          return (
                            <li key={`${item.module}-${item.id}`}>
                              <Link
                                to={`/${item.module}/${item.id}`}
                                className="flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-muted"
                              >
                                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                  <Icon className="size-4" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13px] font-medium text-foreground">{item.title}</span>
                                  {item.subtitle && <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>}
                                </span>
                                <Badge>{MODULE_LABELS[item.module]}</Badge>
                                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">{formatRelative(item.updatedAt)}</span>
                              </Link>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </Card>

                  <Card>
                    <CardHeader
                      title="Recent processing activity"
                      description={data.activeJobs > 0 ? `${data.activeJobs} task${data.activeJobs === 1 ? '' : 's'} in progress.` : 'The latest AI processing tasks.'}
                      action={
                        <Link to="/history" className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-primary hover:underline">
                          View history
                          <ArrowRight className="size-3.5" />
                        </Link>
                      }
                    />
                    {data.recentJobs.length === 0 ? (
                      <p className="px-5 pb-5 text-[13px] text-muted-foreground">Nothing has been processed yet.</p>
                    ) : (
                      <ul className="px-2.5 pb-2.5">
                        {data.recentJobs.map((job) => (
                          <li key={job.id}>
                            <Link to="/history" className="flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-muted">
                              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{job.label}</span>
                              <JobStatusBadge status={job.status} />
                              <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">
                                {formatRelative(job.endedAt ?? job.startedAt ?? job.createdAt)}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                </div>
              </>
            )}
          </>
        )}
      </div>
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </Page>
  )
}
