import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Check, ChevronDown, ListOrdered, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, NotesDocument, PipelineStatus } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { useActiveAI } from '@/lib/queries'
import { cn, formatDateTime, plural } from '@/lib/utils'
import { stageLabel } from '@/components/status'
import { Badge, Button, EmptyState, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, Menu, MenuItem } from '@/components/ui/overlays'
import { useAnalysis, useGaps, importIndexes } from './hooks'
import { ConfidenceBadge, OrderTable, type OrderRowData } from './OrderTable'
import { GapAlerts } from './GapAlerts'
import { flagUncertainPages, proposalDiffers, proposedSequence } from './order-utils'
import type { StepId } from './DocumentWorkspace'

/** Step 2: analyse the pages, review the proposed reading order and the gap alerts, decide what to apply. */
export function OrderStep({
  document,
  pages,
  pipeline,
  onNavigate
}: {
  document: NotesDocument
  pages: DocumentPage[]
  pipeline: PipelineStatus | undefined
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const ai = useActiveAI()
  const analysis = useAnalysis(document.id)
  const gaps = useGaps(document.id)
  const [starting, setStarting] = useState(false)
  const [confirmApply, setConfirmApply] = useState(false)
  const [dismissedId, setDismissedId] = useState<string | null>(null)
  const [view, setView] = useState<'current' | 'proposed'>('current')
  const [order, setOrder] = useState<string[] | null>(null)

  useEffect(() => setOrder(null), [pages])

  const current = useMemo(() => {
    if (!order) return pages
    const byId = new Map(pages.map((page) => [page.id, page]))
    const result = order.map((id) => byId.get(id)).filter((page): page is DocumentPage => !!page)
    return result.length === pages.length ? result : pages
  }, [order, pages])

  const data = analysis.data ?? null
  const currentIds = current.map((page) => page.id)
  const differs = !!data && proposalDiffers(currentIds, data.proposal)
  const uncertain = useMemo(() => (data ? flagUncertainPages(currentIds, data.proposal) : new Set<string>()), [data, currentIds])
  const dismissed = !!data && dismissedId === data.id
  const running = !!pipeline?.activeJobs.some((job) => job.kind === 'analyze-page' || job.kind === 'analyze-document')
  const locked = pages.filter((page) => page.positionLocked).length

  const rows: OrderRowData[] = useMemo(() => {
    const imports = importIndexes(pages)
    const proposalById = new Map(data?.proposal.map((entry) => [entry.pageId, entry]) ?? [])
    const sequence = view === 'proposed' && data ? proposedSequence(current, data.proposal) : current
    return sequence.map((page) => ({
      page,
      importIndex: imports.get(page.id) ?? 0,
      currentPosition: current.indexOf(page),
      proposal: proposalById.get(page.id) ?? null,
      uncertain: uncertain.has(page.id)
    }))
  }, [pages, current, data, view, uncertain])

  const analyse = async (force: boolean) => {
    setStarting(true)
    try {
      const { queued } = await api('notes.analyze', { documentId: document.id, force })
      toast.success(queued === 0 ? 'Document analysis started' : `${plural(queued, 'page')} queued for analysis`, {
        description: 'The order proposal and gap alerts appear here when the analysis completes.'
      })
    } catch (error) {
      notifyError(error)
    } finally {
      setStarting(false)
    }
  }

  const apply = async () => {
    await api('notes.applyProposedOrder', { documentId: document.id })
    toast.success('Proposed order applied', { description: locked ? `${plural(locked, 'locked page')} kept their position.` : undefined })
  }

  const reorder = (pageIds: string[]) => {
    setOrder(pageIds)
    api('notes.reorderPages', { documentId: document.id, pageIds }).catch((error) => {
      setOrder(null)
      notifyError(error, 'The new order could not be saved')
    })
  }

  if (pages.length === 0) {
    return <EmptyState icon={ListOrdered} title="Import pages first" description="The analysis needs at least one page." action={<Button variant="primary" onClick={() => onNavigate('pages')}>Go to Pages</Button>} />
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1180px] space-y-5 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex">
            <Button variant="primary" className="rounded-r-none" loading={starting} disabled={!ai || running} onClick={() => void analyse(false)}>
              <Sparkles /> {data ? 'Analyse changed pages & update proposal' : 'Analyse pages & propose order'}
            </Button>
            <Menu
              trigger={
                <Button variant="primary" size="icon" className="rounded-l-none border-l border-primary-foreground/25" aria-label="More analysis options" disabled={!ai || running}>
                  <ChevronDown />
                </Button>
              }
            >
              <MenuItem onSelect={() => void analyse(true)}>Re-analyse all pages</MenuItem>
            </Menu>
          </div>
          {!ai && (
            <span className="flex items-center gap-1.5 text-xs text-warning">
              <AlertTriangle className="size-3.5" /> Analysis needs an AI provider.{' '}
              <Link to="/settings/ai" className="font-medium underline">
                Configure AI
              </Link>
            </span>
          )}
          {running && pipeline && (
            <span className="text-xs text-primary">
              Analysing… {pipeline.analyzedPages}/{pipeline.pageCount} pages analysed · {pipeline.activeJobs.map((job) => stageLabel(job.stage)).join(', ')}
            </span>
          )}
          {!running && pipeline && !data && pipeline.analyzedPages > 0 && (
            <span className="text-xs text-muted-foreground">
              {pipeline.analyzedPages}/{pipeline.pageCount} pages analysed
            </span>
          )}
          <Button variant="subtle" className="ml-auto" onClick={() => onNavigate('process')}>
            Continue to processing <ArrowRight />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The AI never changes the order of your pages on its own: it proposes an order with its reasons, and nothing moves until you click “Apply proposed order”. Locked pages always keep their place.
        </p>

        {analysis.isLoading ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : data ? (
          <>
            {data.stale && (
              <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-[13px] text-warning">
                <AlertTriangle className="size-4 shrink-0" /> Pages changed since this analysis — re-analyse to refresh the proposal and the gap alerts.
              </div>
            )}
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">{data.subject || 'Subject not identified'}</h2>
                <ConfidenceBadge confidence={data.overallConfidence} />
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {data.model} · {formatDateTime(data.createdAt)}
                </span>
              </div>
              {data.outline.length > 0 && (
                <ol className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {data.outline.map((item, index) => (
                    <li key={index} className="rounded-md bg-muted px-2 py-0.5 text-foreground">
                      {index + 1}. {item}
                    </li>
                  ))}
                </ol>
              )}
              {data.notes && <p className="mt-2 text-[13px] text-muted-foreground">{data.notes}</p>}
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">Proposed order</h2>
                {differs ? <Badge tone="warning">Differs from the current order</Badge> : <Badge tone="success"><Check /> Matches the current order</Badge>}
                {uncertain.size > 0 && <Badge tone="warning">{plural(uncertain.size, 'page')} to check</Badge>}
                {locked > 0 && <Badge>{plural(locked, 'locked page')}</Badge>}
                <div className="ml-auto flex rounded-lg border border-border p-0.5 text-xs">
                  {(['current', 'proposed'] as const).map((item) => (
                    <button key={item} onClick={() => setView(item)} className={cn('rounded-md px-2 py-1', view === item ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground')}>
                      {item === 'current' ? 'Rows in current order' : 'Rows in proposed order'}
                    </button>
                  ))}
                </div>
              </div>
              <OrderTable rows={rows} draggable={view === 'current'} onReorder={reorder} />
              <p className="text-xs text-muted-foreground">
                {view === 'current' ? 'Drag the handle to reorder by hand — saved immediately.' : 'Switch to “Rows in current order” to reorder by hand.'} Highlighted rows are pages to check.
              </p>
              {differs && !dismissed && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-accent/60 px-3.5 py-2.5">
                  <span className="text-[13px] text-accent-foreground">Apply the proposed order? Locked pages keep their place; everything else moves to the suggested positions.</span>
                  <span className="ml-auto flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => (data.overallConfidence === 'high' ? void apply().catch(notifyError) : setConfirmApply(true))}>
                      Apply proposed order
                    </Button>
                    <Button size="sm" onClick={() => setDismissedId(data.id)}>
                      Keep current order
                    </Button>
                  </span>
                </div>
              )}
              {differs && dismissed && (
                <p className="text-xs text-muted-foreground">
                  You kept the current order.{' '}
                  <button className="font-medium text-primary underline" onClick={() => setDismissedId(null)}>
                    Show the proposal again
                  </button>
                </p>
              )}
            </section>
          </>
        ) : (
          <section className="rounded-xl border border-dashed border-input px-4 py-6 text-center text-[13px] text-muted-foreground">
            No analysis yet. The AI reads each page (topic, headings, first and last words, page number) and then proposes a reading order and flags possible missing content.
          </section>
        )}

        <GapAlerts document={document} pages={current} gaps={gaps.data ?? []} pipeline={pipeline} analysed={!!data} onNavigate={onNavigate} />
      </div>

      <ConfirmDialog
        open={confirmApply}
        onOpenChange={setConfirmApply}
        title="Apply the proposed order?"
        confirmLabel="Apply order"
        destructive={false}
        description={`The analysis is ${data?.overallConfidence ?? 'low'} confidence overall. ${locked ? `${plural(locked, 'locked page')} keep their current position; the other pages` : 'All pages'} move to the suggested positions. You can still drag pages afterwards.`}
        onConfirm={apply}
      />
    </div>
  )
}
