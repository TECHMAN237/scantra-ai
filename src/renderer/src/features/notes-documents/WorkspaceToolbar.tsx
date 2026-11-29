import { Link } from 'react-router-dom'
import { AlertTriangle, Check, Cpu, FileOutput, Loader2, MessageSquareCode } from 'lucide-react'
import type { PipelineStatus, ProcessingMode } from '@shared/types'
import { PROCESSING_MODES } from '@shared/constants'
import { useActiveAI } from '@/lib/queries'
import { cn, plural } from '@/lib/utils'
import { Badge, Button, Spinner } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { stageLabel } from '@/components/status'
import { useWorkspaceStore } from './workspace-context'

const MODE_SHORT: Record<ProcessingMode, string> = { faithful: 'Faithful', clean: 'Clean', structure: 'Structured', enhanced: 'Enhanced', academic: 'Academic' }

export const modeLabel = (mode: ProcessingMode): string => PROCESSING_MODES.find((item) => item.mode === mode)?.title ?? mode

function SaveIndicator() {
  const { saveState } = useWorkspaceStore()
  if (saveState === 'idle') return null
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
      {saveState === 'saved' && (
        <>
          <Check className="size-3.5 text-success" /> Saved
        </>
      )}
      {saveState === 'dirty' && 'Unsaved changes'}
      {saveState === 'saving' && (
        <>
          <Spinner className="size-3.5" /> Saving
        </>
      )}
      {saveState === 'error' && <span className="text-destructive">Not saved</span>}
    </span>
  )
}

function PipelineSummary({ status }: { status: PipelineStatus | undefined }) {
  if (!status) return null
  const running = status.activeJobs.length > 0
  const label = running
    ? `${plural(status.activeJobs.length, 'job')} running`
    : status.pageCount === 0
      ? 'No pages'
      : `${status.analyzedPages}/${status.pageCount} analysed · ${status.extractedPages}/${status.pageCount} extracted`
  return (
    <Tooltip
      label={
        <span>
          {status.analyzedPages} of {status.pageCount} pages analysed · {status.extractedPages} extracted ·{' '}
          {status.hasDocumentAnalysis ? (status.analysisStale ? 'document analysis out of date' : 'document analysed') : 'document not analysed'} ·{' '}
          {plural(status.openGaps, 'open gap alert')}
        </span>
      }
    >
      <span className={cn('flex items-center gap-1.5 text-xs', running ? 'text-primary' : 'text-muted-foreground')}>
        {running ? <Loader2 className="size-3.5 animate-spin" /> : status.analysisStale ? <AlertTriangle className="size-3.5 text-warning" /> : null}
        {label}
        {status.openGaps > 0 && !running && <Badge tone="danger">{plural(status.openGaps, 'gap')}</Badge>}
      </span>
    </Tooltip>
  )
}

/** Right-hand side of the workspace header: live status and quick actions shared by every step. */
export function WorkspaceToolbar({
  mode,
  pipeline,
  onViewPrompt,
  onExport
}: {
  mode: ProcessingMode
  pipeline: PipelineStatus | undefined
  onViewPrompt: () => void
  onExport: () => void
}) {
  const ai = useActiveAI()
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <PipelineSummary status={pipeline} />
      <SaveIndicator />
      {ai ? (
        <Tooltip label={`${ai.providerLabel} · ${ai.model}`}>
          <Link to="/settings/ai" className="flex max-w-56 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <Cpu className="size-3.5 shrink-0" />
            <span className="truncate">
              {ai.providerLabel} · {ai.model}
            </span>
          </Link>
        </Tooltip>
      ) : (
        <Link to="/settings/ai" className="flex items-center gap-1.5 text-xs font-medium text-warning hover:underline">
          <AlertTriangle className="size-3.5" /> AI not configured
        </Link>
      )}
      <Tooltip label={modeLabel(mode)}>
        <Badge tone="primary">{MODE_SHORT[mode]}</Badge>
      </Tooltip>
      <Button size="sm" variant="ghost" onClick={onViewPrompt}>
        <MessageSquareCode /> View AI prompt
      </Button>
      <Button size="sm" variant="primary" onClick={onExport}>
        <FileOutput /> Export
      </Button>
    </div>
  )
}

/** Step-based progress while jobs run: one line per active job and its stage. Never a percentage. */
export function ProgressStrip({ status }: { status: PipelineStatus | undefined }) {
  if (!status || status.activeJobs.length === 0) return null
  const visible = status.activeJobs.slice(0, 4)
  const hidden = status.activeJobs.length - visible.length
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-accent/50 px-6 py-1.5 text-xs text-accent-foreground" role="status">
      <Loader2 className="size-3.5 animate-spin" />
      {visible.map((job, index) => (
        <span key={`${job.kind}-${index}`} className="flex items-center gap-1.5">
          <span className="font-medium">{stageLabel(job.stage)}</span>
          <span className="truncate text-accent-foreground/80">· {job.label}</span>
        </span>
      ))}
      {hidden > 0 && <span>+ {plural(hidden, 'more job')}</span>}
      <span className="ml-auto tabular-nums">
        {status.analyzedPages}/{status.pageCount} analysed · {status.extractedPages}/{status.pageCount} extracted
      </span>
    </div>
  )
}
