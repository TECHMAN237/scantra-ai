import { useState } from 'react'
import { AlertOctagon, AlertTriangle, ChevronDown, ChevronRight, Eye, FilePlus2, Lightbulb, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, GapAlert, GapStatus, PipelineStatus } from '@shared/types'
import { AI_SUGGESTION_LABEL } from '@shared/constants'
import { api, notifyError } from '@/lib/api'
import { useActiveAI } from '@/lib/queries'
import { cn, plural } from '@/lib/utils'
import { Badge, Button } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/overlays'
import { useFilePicker } from '@/components/Dropzone'
import { ConfidenceBadge } from './OrderTable'
import { usePageImport } from './hooks'
import { describeGapPosition, gapInsertIndex } from './order-utils'
import type { StepId } from './DocumentWorkspace'

const STATUS_LABEL: Record<GapStatus, string> = { open: 'Open', ignored: 'Ignored', confirmed: 'Confirmed missing', resolved: 'Resolved' }

function GapCard({
  gap,
  pages,
  suggesting,
  onNavigate,
  onAddPage
}: {
  gap: GapAlert
  pages: DocumentPage[]
  suggesting: boolean
  onNavigate: (step: StepId, pageId?: string) => void
  onAddPage: (gap: GapAlert) => void
}) {
  const ai = useActiveAI()
  const [confirmInsert, setConfirmInsert] = useState(false)
  const where = describeGapPosition(gap, pages)
  const likely = gap.severity === 'likely'
  const setStatus = (status: GapStatus) => api('notes.updateGap', { gapId: gap.id, status }).catch(notifyError)
  const suggest = () =>
    api('notes.suggestGap', { gapId: gap.id })
      .then(() => toast.success('Reconstruction requested', { description: 'The suggestion will appear here when the AI answers.' }))
      .catch(notifyError)
  const reviewPageId = gap.afterPageId ?? gap.beforePageId ?? undefined
  const canInsert = gap.afterPageId !== null && pages.some((page) => page.id === gap.afterPageId)

  return (
    <article className={cn('rounded-xl border p-4', likely ? 'border-destructive/40 bg-destructive-soft/60' : 'border-warning/40 bg-warning-soft/60')}>
      <div className="flex flex-wrap items-center gap-2">
        {likely ? <AlertOctagon className="size-4 text-destructive" /> : <AlertTriangle className="size-4 text-warning" />}
        <h3 className={cn('text-sm font-semibold', likely ? 'text-destructive' : 'text-warning')}>Possible missing content detected {where.label}</h3>
        <Badge tone={likely ? 'danger' : 'warning'}>{likely ? 'Likely' : 'Possible'}</Badge>
        {gap.suspectedTopic && <Badge>Topic: {gap.suspectedTopic}</Badge>}
      </div>
      <p className="mt-2 text-[13px] text-foreground">{gap.description}</p>
      {gap.evidence && (
        <p className="mt-1 text-xs text-muted-foreground">
          <span className="font-medium">Evidence:</span> {gap.evidence}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => onNavigate('review', reviewPageId)}>
          <Eye /> Review pages
        </Button>
        <Button size="sm" onClick={() => onAddPage(gap)}>
          <FilePlus2 /> Add a missing page here
        </Button>
        {!gap.suggestion && (
          <Button size="sm" disabled={!ai || !canInsert || suggesting} loading={suggesting} onClick={() => void suggest()} title={!ai ? 'Configure an AI provider first' : !canInsert ? 'A suggestion needs a page before the gap' : undefined}>
            <Lightbulb /> {suggesting ? 'Suggesting…' : 'Suggest reconstruction'}
          </Button>
        )}
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => void setStatus('confirmed')}>
            Confirm missing content
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void setStatus('ignored')}>
            Ignore
          </Button>
        </span>
      </div>

      {gap.suggestion && (
        <div className="mt-3 rounded-lg border-2 border-dashed border-destructive bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="danger">{AI_SUGGESTION_LABEL}</Badge>
            <ConfidenceBadge confidence={gap.suggestion.confidence} />
            <span className="text-[11px] text-muted-foreground">{gap.suggestion.model}</span>
          </div>
          <pre className="mt-2 max-h-56 overflow-y-auto font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">{gap.suggestion.content}</pre>
          <p className="mt-2 text-xs text-muted-foreground">
            <span className="font-medium">Why:</span> {gap.suggestion.rationale}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" disabled={!canInsert} onClick={() => setConfirmInsert(true)}>
              Insert as labelled suggestion
            </Button>
            <Button size="sm" variant="ghost" disabled={!ai || suggesting} onClick={() => void suggest()}>
              <RotateCcw /> Suggest again
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmInsert}
        onOpenChange={setConfirmInsert}
        title="Insert the AI suggestion?"
        confirmLabel="Insert suggestion"
        destructive={false}
        description={`The text will be appended to page ${where.after ?? ''} inside a block labelled “${AI_SUGGESTION_LABEL}”. It stays visibly marked as AI-written in the editor and in every export, and you can delete it at any time.`}
        onConfirm={async () => {
          await api('notes.insertGapSuggestion', { gapId: gap.id })
          toast.success('Suggestion inserted', { action: { label: 'Review', onClick: () => onNavigate('review', gap.afterPageId ?? undefined) } })
        }}
      />
    </article>
  )
}

/** Gap alerts of the document: open ones as cards, the others in a collapsed list that can reopen them. */
export function GapAlerts({
  document,
  pages,
  gaps,
  pipeline,
  analysed,
  onNavigate
}: {
  document: { id: string }
  pages: DocumentPage[]
  gaps: GapAlert[]
  pipeline: PipelineStatus | undefined
  analysed: boolean
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const [othersOpen, setOthersOpen] = useState(false)
  const [target, setTarget] = useState<GapAlert | null>(null)
  const { importFiles, state } = usePageImport(document.id)
  const picker = useFilePicker((files) => {
    if (target) void importFiles(files, gapInsertIndex(target, pages))
  })
  const open = gaps.filter((gap) => gap.status === 'open')
  const others = gaps.filter((gap) => gap.status !== 'open')
  const suggesting = !!pipeline?.activeJobs.some((job) => job.kind === 'suggest-gap')

  const addPage = (gap: GapAlert) => {
    setTarget(gap)
    setTimeout(picker.open, 0)
  }

  return (
    <section className="space-y-3">
      {picker.input}
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">Gap alerts</h2>
        {open.length > 0 && <Badge tone="danger">{plural(open.length, 'open alert')}</Badge>}
        {state.running && <span className="text-xs text-muted-foreground">Importing {state.current}…</span>}
      </div>
      {open.length === 0 ? (
        <p className="rounded-lg border border-dashed border-input px-3 py-3 text-xs text-muted-foreground">
          {analysed ? 'No missing content was detected between consecutive pages.' : 'Gap alerts appear here after the analysis.'}
        </p>
      ) : (
        open.map((gap) => <GapCard key={gap.id} gap={gap} pages={pages} suggesting={suggesting} onNavigate={onNavigate} onAddPage={addPage} />)
      )}
      {others.length > 0 && (
        <div className="rounded-lg border border-border">
          <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-medium text-foreground" onClick={() => setOthersOpen((value) => !value)} aria-expanded={othersOpen}>
            {othersOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            Other alerts ({others.length})
          </button>
          {othersOpen && (
            <ul className="divide-y divide-border border-t border-border">
              {others.map((gap) => (
                <li key={gap.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                  <Badge>{STATUS_LABEL[gap.status]}</Badge>
                  <span className="min-w-0 flex-1 truncate text-foreground" title={gap.description}>
                    {describeGapPosition(gap, pages).label}: {gap.description}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void api('notes.updateGap', { gapId: gap.id, status: 'open' }).catch(notifyError)}>
                    Reopen
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
