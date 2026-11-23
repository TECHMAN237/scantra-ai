import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, FileText, History, RotateCcw, SearchX, Table2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { JobKind, JobStatus, ModuleId, ProcessingJob } from '@shared/types'
import { api, errorMessage, notifyError } from '@/lib/api'
import { useJobs } from '@/lib/queries'
import { plural } from '@/lib/utils'
import { Badge, Button, Card, EmptyState, ErrorState, Page, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, Select } from '@/components/ui/overlays'
import { JOB_KIND_LABELS } from '@/components/status'
import { JobsTable, MODULE_LABELS, isActiveJob } from './JobsTable'

type StatusFilter = 'all' | JobStatus
type ModuleFilter = 'all' | ModuleId
type KindFilter = 'all' | JobKind

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'processing', label: 'Processing' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' }
]

const MODULE_OPTIONS: { value: ModuleFilter; label: string }[] = [
  { value: 'all', label: 'All modules' },
  { value: 'notes', label: MODULE_LABELS.notes },
  { value: 'extraction', label: MODULE_LABELS.extraction }
]

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All kinds' },
  ...(Object.keys(JOB_KIND_LABELS) as JobKind[]).map((kind) => ({ value: kind, label: JOB_KIND_LABELS[kind] }))
]

function Summary({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <Card className="flex items-center gap-3 px-4 py-3">
      <span className={`size-2 shrink-0 rounded-full ${tone}`} />
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <span className="ml-auto text-lg font-semibold text-foreground tabular-nums">{value.toLocaleString()}</span>
    </Card>
  )
}

interface ProjectGroup {
  parentId: string
  title: string
  module: ModuleId
  link: string | null
  jobs: ProcessingJob[]
  latestAt: number
  /** Targets whose latest attempt failed or was cancelled. */
  toRetry: number
  running: number
}

/** Tasks of one document or project, with its counts and a one-click retry of what failed. */
function ProjectSection({ group }: { group: ProjectGroup }) {
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const completed = group.jobs.filter((job) => job.status === 'completed').length
  const retry = async () => {
    setRetrying(true)
    try {
      const { queued } = await api('jobs.retryFailed', { parentId: group.parentId })
      toast.success(`${plural(queued, 'task')} sent again`, { description: 'Requests are paced to your provider’s rate limit, so they no longer fail for going too fast.' })
    } catch (error) {
      notifyError(error)
    } finally {
      setRetrying(false)
    }
  }
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 px-1">
        {group.module === 'notes' ? <FileText className="size-4 text-primary" /> : <Table2 className="size-4 text-primary" />}
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{group.title}</h2>
        <Badge>{MODULE_LABELS[group.module]}</Badge>
        <span className="text-xs text-muted-foreground">
          {plural(group.jobs.length, 'task')} · {completed} completed{group.running ? ` · ${group.running} running` : ''}
          {group.toRetry ? ` · ${group.toRetry} to retry` : ''}
        </span>
        <span className="ml-auto flex gap-1.5">
          {group.toRetry > 0 && (
            <Button size="sm" variant="primary" loading={retrying} onClick={() => void retry()}>
              <RotateCcw /> Retry failed ({group.toRetry})
            </Button>
          )}
          {group.link && (
            <Button size="sm" variant="ghost" onClick={() => navigate(group.link as string)}>
              <ExternalLink /> Open
            </Button>
          )}
        </span>
      </div>
      <JobsTable jobs={group.jobs} />
    </section>
  )
}

export function HistoryPage() {
  const query = useJobs()
  const [params, setParams] = useSearchParams()
  const notesList = useQuery({ queryKey: ['notes', 'list'], queryFn: () => api('notes.list') })
  const projectsList = useQuery({ queryKey: ['extraction', 'list'], queryFn: () => api('extraction.list') })
  const [status, setStatus] = useState<StatusFilter>('all')
  const [module, setModule] = useState<ModuleFilter>('all')
  const [kind, setKind] = useState<KindFilter>('all')
  const project = params.get('project') ?? 'all'
  const setProject = (value: string) => setParams(value === 'all' ? {} : { project: value }, { replace: true })
  const [confirmClear, setConfirmClear] = useState(false)
  const [, setTick] = useState(0)

  const jobs = useMemo(() => query.data ?? [], [query.data])
  const active = jobs.filter(isActiveJob).length
  const completed = jobs.filter((job) => job.status === 'completed').length
  const failed = jobs.filter((job) => job.status === 'failed').length
  const finished = jobs.length - active

  // Running durations are computed from the clock, so re-render every second while something is active.
  useEffect(() => {
    if (active === 0) return
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [active])

  // Names of the documents and projects the tasks belong to; deleted ones keep a generic name.
  const owners = useMemo(() => {
    const map = new Map<string, { title: string; link: string }>()
    for (const document of notesList.data ?? []) map.set(document.id, { title: document.title, link: `/notes/${document.id}` })
    for (const item of projectsList.data ?? []) map.set(item.id, { title: item.name, link: `/extraction/${item.id}` })
    return map
  }, [notesList.data, projectsList.data])

  const projectOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const job of jobs) if (!seen.has(job.parentId)) seen.set(job.parentId, owners.get(job.parentId)?.title ?? 'Deleted item')
    return [{ value: 'all', label: 'All projects' }, ...[...seen].map(([value, label]) => ({ value, label }))]
  }, [jobs, owners])

  const visible = useMemo(
    () =>
      jobs.filter(
        (job) =>
          (status === 'all' || job.status === status) &&
          (module === 'all' || job.module === module) &&
          (kind === 'all' || job.kind === kind) &&
          (project === 'all' || job.parentId === project)
      ),
    [jobs, status, module, kind, project]
  )

  // One section per document or project, most recently active first.
  const groups = useMemo(() => {
    const byParent = new Map<string, ProcessingJob[]>()
    for (const job of visible) byParent.set(job.parentId, [...(byParent.get(job.parentId) ?? []), job])
    return [...byParent].map(([parentId, items]): ProjectGroup => {
      const latest = new Map<string, ProcessingJob>()
      for (const job of jobs.filter((item) => item.parentId === parentId)) {
        const key = `${job.kind}:${job.targetId}`
        const current = latest.get(key)
        if (!current || job.createdAt > current.createdAt) latest.set(key, job)
      }
      const owner = owners.get(parentId)
      return {
        parentId,
        title: owner?.title ?? 'Deleted document or project',
        module: items[0].module,
        link: owner?.link ?? null,
        jobs: items,
        latestAt: Math.max(...items.map((job) => job.createdAt)),
        toRetry: [...latest.values()].filter((job) => job.status === 'failed' || job.status === 'cancelled').length,
        running: items.filter(isActiveJob).length
      }
    }).sort((a, b) => b.latestAt - a.latestAt)
  }, [visible, jobs, owners])

  const resetFilters = () => {
    setStatus('all')
    setModule('all')
    setKind('all')
    setProject('all')
  }

  return (
    <Page
      title="Processing History"
      description="Every AI processing task, with its status and result."
      actions={
        <Button onClick={() => setConfirmClear(true)} disabled={finished === 0}>
          <Trash2 />
          Clear finished
        </Button>
      }
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {query.isLoading ? (
          <>
            <div className="grid grid-cols-3 gap-3">
              <Skeleton className="h-14 rounded-xl" />
              <Skeleton className="h-14 rounded-xl" />
              <Skeleton className="h-14 rounded-xl" />
            </div>
            <Skeleton className="h-72 rounded-xl" />
          </>
        ) : query.error ? (
          <div className="-m-6">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        ) : jobs.length === 0 ? (
          <Card>
            <EmptyState
              icon={History}
              title="No processing tasks yet"
              description="Tasks appear here when you process the pages of a notes document or the forms of a data extraction project."
            />
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3">
              <Summary label="Active" value={active} tone="bg-primary" />
              <Summary label="Completed" value={completed} tone="bg-success" />
              <Summary label="Failed" value={failed} tone="bg-destructive" />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={project} onValueChange={setProject} options={projectOptions} className="w-56" aria-label="Filter by project" />
              <Select value={status} onValueChange={setStatus} options={STATUS_OPTIONS} className="w-44" aria-label="Filter by status" />
              <Select value={module} onValueChange={setModule} options={MODULE_OPTIONS} className="w-44" aria-label="Filter by module" />
              <Select value={kind} onValueChange={setKind} options={KIND_OPTIONS} className="w-48" aria-label="Filter by kind" />
              <span className="ml-auto text-[13px] text-muted-foreground">
                {visible.length === jobs.length ? plural(jobs.length, 'task') : `${visible.length} of ${plural(jobs.length, 'task')}`}
              </span>
            </div>

            {visible.length === 0 ? (
              <Card>
                <EmptyState
                  icon={SearchX}
                  title="No tasks match these filters"
                  description="Change the status, module or kind filter to see other tasks."
                  action={<Button onClick={resetFilters}>Reset filters</Button>}
                />
              </Card>
            ) : (
              <div className="space-y-6">
                {groups.map((group) => (
                  <ProjectSection key={group.parentId} group={group} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear finished tasks?"
        description={`${plural(finished, 'completed, failed or cancelled task')} will be removed from the history. Documents, records and exports are not affected. Tasks that are queued or processing stay in the list.`}
        confirmLabel="Clear finished"
        onConfirm={() => api('jobs.clearFinished').catch(notifyError)}
      />
    </Page>
  )
}
