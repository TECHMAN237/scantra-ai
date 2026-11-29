import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, ExternalLink, MoreHorizontal, RotateCcw, Square } from 'lucide-react'
import type { ModuleId, ProcessingJob, ProviderId } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { PROVIDER_LABELS } from '@/lib/queries'
import { formatDateTime, formatDuration } from '@/lib/utils'
import { Badge, Button, Card } from '@/components/ui/primitives'
import { Dialog, Menu, MenuItem } from '@/components/ui/overlays'
import { JobKindBadge, JobStatusBadge, stageLabel } from '@/components/status'

export const MODULE_LABELS: Record<ModuleId, string> = { notes: 'Notes', extraction: 'Data extraction' }

export const isActiveJob = (job: ProcessingJob): boolean => job.status === 'queued' || job.status === 'processing'

const providerLabel = (provider: string): string =>
  provider in PROVIDER_LABELS ? PROVIDER_LABELS[provider as ProviderId] : provider

function aiLabel(job: ProcessingJob): string {
  const parts = [job.provider ? providerLabel(job.provider) : null, job.model].filter((part): part is string => !!part)
  return parts.length > 0 ? parts.join(' · ') : '—'
}

/** Where the result of a finished task lives, by task kind. */
export function resultPath(job: ProcessingJob): string {
  switch (job.kind) {
    case 'extract-page':
      return `/notes/${job.parentId}?step=review&page=${encodeURIComponent(job.targetId)}`
    case 'analyze-page':
    case 'analyze-document':
    case 'suggest-gap':
      return `/notes/${job.parentId}?step=order`
    case 'generate-document':
    case 'transform-document':
      return `/convert/${job.parentId}`
    case 'extract-form':
      return `/extraction/${job.parentId}?tab=records`
  }
}

function ErrorDetailsDialog({ job, onClose }: { job: ProcessingJob | null; onClose: () => void }) {
  return (
    <Dialog
      open={job !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Error details"
      description={job?.label}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {job && (
        <div className="space-y-4 text-[13px]">
          <div>
            <div className="text-xs font-medium text-muted-foreground">Message</div>
            <p className="mt-1 rounded-lg bg-destructive-soft px-3 py-2 text-destructive select-text">
              {job.errorMessage ?? 'No message was recorded for this task.'}
            </p>
          </div>
          <div>
            <div className="text-xs font-medium text-muted-foreground">Error code</div>
            <p className="mt-1 font-mono text-xs text-foreground select-text">{job.errorCode ?? '—'}</p>
          </div>
        </div>
      )}
    </Dialog>
  )
}

const TH = 'px-3 py-2.5 text-left text-xs font-medium text-muted-foreground'

/** Processing tasks with their status and the actions available for each one. */
export function JobsTable({ jobs }: { jobs: ProcessingJob[] }) {
  const navigate = useNavigate()
  const [errorJob, setErrorJob] = useState<ProcessingJob | null>(null)

  const cancel = (job: ProcessingJob) => api('jobs.cancel', { jobId: job.id }).catch(notifyError)
  const retry = (job: ProcessingJob) => api('jobs.retry', { jobId: job.id }).catch(notifyError)

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] table-fixed border-collapse text-[13px]">
          <colgroup>
            <col />
            <col className="w-[138px]" />
            <col className="w-[112px]" />
            <col className="w-[150px]" />
            <col className="w-[150px]" />
            <col className="w-[132px]" />
            <col className="w-[74px]" />
            <col className="w-[48px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className={`${TH} pl-5`}>Task</th>
              <th className={TH}>Kind</th>
              <th className={TH}>Module</th>
              <th className={TH}>Status</th>
              <th className={TH}>Provider · model</th>
              <th className={TH}>Started</th>
              <th className={TH}>Duration</th>
              <th className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => {
              const active = isActiveJob(job)
              const canRetry = job.status === 'failed' || job.status === 'cancelled'
              const hasError = !!job.errorMessage || !!job.errorCode
              const ai = aiLabel(job)
              const showStage = active && job.stage !== 'queued'
              return (
                <tr key={job.id} className="border-b border-border last:border-b-0 hover:bg-muted/40">
                  <td className="truncate py-2.5 pr-3 pl-5 font-medium text-foreground" title={job.label}>
                    {job.label}
                  </td>
                  <td className="px-3 py-2.5">
                    <JobKindBadge kind={job.kind} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge>{MODULE_LABELS[job.module]}</Badge>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-col items-start gap-0.5">
                      <JobStatusBadge status={job.status} />
                      {showStage && (
                        <span className="truncate pl-0.5 text-[11px] text-muted-foreground" title={stageLabel(job.stage)}>
                          {stageLabel(job.stage)}…
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="truncate px-3 py-2.5 text-muted-foreground" title={ai}>
                    {ai}
                  </td>
                  <td className="truncate px-3 py-2.5 text-muted-foreground">{job.startedAt ? formatDateTime(job.startedAt) : '—'}</td>
                  <td className="px-3 py-2.5 text-muted-foreground tabular-nums">
                    {job.status === 'queued' ? '—' : formatDuration(job.startedAt, job.endedAt)}
                  </td>
                  <td className="py-1.5 pr-3 text-right">
                    <Menu
                      trigger={
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${job.label}`}>
                          <MoreHorizontal />
                        </Button>
                      }
                    >
                      {active && (
                        <MenuItem onSelect={() => void cancel(job)}>
                          <Square />
                          Cancel
                        </MenuItem>
                      )}
                      {canRetry && (
                        <MenuItem onSelect={() => void retry(job)}>
                          <RotateCcw />
                          Retry
                        </MenuItem>
                      )}
                      {job.status === 'completed' && (
                        <MenuItem onSelect={() => navigate(resultPath(job))}>
                          <ExternalLink />
                          Open result
                        </MenuItem>
                      )}
                      {hasError && (
                        <MenuItem onSelect={() => setErrorJob(job)}>
                          <CircleAlert />
                          View error details
                        </MenuItem>
                      )}
                    </Menu>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <ErrorDetailsDialog job={errorJob} onClose={() => setErrorJob(null)} />
    </Card>
  )
}
