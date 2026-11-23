import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BarChart3, FileStack, ListChecks, Pencil, Rows3 } from 'lucide-react'
import type { ExtractionProject } from '@shared/types'
import { errorMessage } from '@/lib/api'
import { Button, ErrorState, Skeleton } from '@/components/ui/primitives'
import { Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from '@/components/ui/overlays'
import { ProjectDialog } from './ProjectDialog'
import { SchemaTab } from './SchemaTab'
import { FormsTab } from './FormsTab'
import { RecordsTab } from './RecordsTab'
import { AnalyticsTab } from './AnalyticsTab'
import { useProject } from './queries'

const TAB_IDS = ['schema', 'forms', 'records', 'analytics'] as const
type TabId = (typeof TAB_IDS)[number]

const isTabId = (value: string | null): value is TabId => TAB_IDS.some((tab) => tab === value)

const BackLink = () => (
  <Link to="/extraction" className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground">
    <ArrowLeft className="size-3.5" /> Projects
  </Link>
)

const tabPanel = 'flex min-h-0 flex-1 flex-col focus-visible:outline-none data-[state=inactive]:hidden'

function Workspace({ project }: { project: ExtractionProject }) {
  const [params, setParams] = useSearchParams()
  const [renameOpen, setRenameOpen] = useState(false)
  const [schemaDirty, setSchemaDirty] = useState(false)
  // Tab used when the URL does not name one; decided once so it does not jump while data changes.
  const [fallbackTab] = useState<TabId>(() => (project.fields.length === 0 ? 'schema' : project.recordCount > 0 ? 'records' : 'forms'))
  const requested = params.get('tab')
  const tab = isTabId(requested) ? requested : fallbackTab

  const selectTab = (value: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', value)
    setParams(next, { replace: true })
  }

  return (
    <Tabs value={tab} onValueChange={selectTab} className="flex h-full min-w-0 flex-col">
      <header className="shrink-0 border-b border-border bg-card/60 px-7 pt-3.5">
        <BackLink />
        <div className="mt-1 flex items-center gap-1.5">
          <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight text-foreground">{project.name}</h1>
          <Tooltip label="Rename project">
            <Button variant="ghost" size="icon-sm" aria-label="Rename project" onClick={() => setRenameOpen(true)}>
              <Pencil />
            </Button>
          </Tooltip>
        </div>
        {project.description.trim() && <p className="mt-0.5 line-clamp-1 text-[13px] text-muted-foreground">{project.description}</p>}
        <TabsList className="mt-2 border-b-0">
          <TabsTrigger value="schema">
            <ListChecks /> Schema
            <span className="text-xs text-muted-foreground tabular-nums">{project.fields.length}</span>
            {schemaDirty && <span className="size-1.5 rounded-full bg-warning" role="img" aria-label="Unsaved changes" />}
          </TabsTrigger>
          <TabsTrigger value="forms">
            <FileStack /> Forms
            <span className="text-xs text-muted-foreground tabular-nums">{project.formCount}</span>
          </TabsTrigger>
          <TabsTrigger value="records">
            <Rows3 /> Records
            <span className="text-xs text-muted-foreground tabular-nums">{project.recordCount}</span>
          </TabsTrigger>
          <TabsTrigger value="analytics">
            <BarChart3 /> Analytics
          </TabsTrigger>
        </TabsList>
      </header>

      {/* Schema and Forms stay mounted so an unsaved draft or a running import survives a tab switch. */}
      <TabsContent value="schema" forceMount className={tabPanel}>
        <SchemaTab project={project} onDirtyChange={setSchemaDirty} />
      </TabsContent>
      <TabsContent value="forms" forceMount className={tabPanel}>
        <FormsTab project={project} />
      </TabsContent>
      <TabsContent value="records" className={tabPanel}>
        <RecordsTab project={project} />
      </TabsContent>
      <TabsContent value="analytics" className={tabPanel}>
        <AnalyticsTab project={project} />
      </TabsContent>

      <ProjectDialog open={renameOpen} onOpenChange={setRenameOpen} project={project} onSaved={() => undefined} />
    </Tabs>
  )
}

export function ProjectWorkspace() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)

  if (project.isPending) {
    return (
      <div className="flex h-full flex-col gap-4 px-7 py-5">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-9 w-96" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }
  if (project.isError) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="px-7 pt-5">
          <BackLink />
        </div>
        <ErrorState message={errorMessage(project.error)} onRetry={() => void project.refetch()} />
      </div>
    )
  }
  return <Workspace key={project.data.id} project={project.data} />
}
