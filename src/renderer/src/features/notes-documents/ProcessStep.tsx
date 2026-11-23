import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Play, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, NotesDocument, NotesProcessingOptions, PipelineStatus } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { api, notifyError } from '@/lib/api'
import { useActiveAI } from '@/lib/queries'
import { plural } from '@/lib/utils'
import { stageLabel } from '@/components/status'
import { Badge, Button, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/overlays'
import { ImageViewer } from '@/components/ImageViewer'
import { PageRail } from './PageRail'
import { PromptPanel } from './PromptPanel'
import { ModeSelector } from './ModeSelector'
import { usePromptView } from './hooks'
import type { StepId } from './DocumentWorkspace'

/** Step 3: choose the processing mode, inspect the exact prompt, then send pages to the AI. */
export function ProcessStep({
  document,
  pages,
  focusPageId,
  pipeline,
  onNavigate
}: {
  document: NotesDocument
  pages: DocumentPage[]
  focusPageId: string | null
  pipeline: PipelineStatus | undefined
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const ai = useActiveAI()
  const [options, setOptions] = useState<NotesProcessingOptions>(document.options)
  const [selectedId, setSelectedId] = useState<string | null>(focusPageId)
  const [saving, setSaving] = useState(false)
  const [starting, setStarting] = useState(false)
  const [confirmAll, setConfirmAll] = useState(false)
  const [confirmPage, setConfirmPage] = useState(false)

  // Pick up changes saved elsewhere, but keep instructions the user is still typing.
  useEffect(() => {
    setOptions((current) => ({ ...document.options, customInstructions: current.customInstructions }))
  }, [document.options])

  const selected = pages.find((page) => page.id === selectedId) ?? pages[0] ?? null
  const selectedIndex = selected ? pages.indexOf(selected) : 0
  const pending = pages.filter((page) => page.status === 'imported' || page.status === 'failed')
  const active = pages.filter((page) => page.status === 'queued' || page.status === 'processing')
  const processed = pages.filter((page) => page.status === 'processed')
  const notAnalysed = pages.filter((page) => !page.analysis).length

  // Built by the main process with the same code as the real request; draft options are previewed as typed.
  const prompt = usePromptView(document.id, 'extraction', selected?.id, options)

  const persist = async (next: NotesProcessingOptions) => {
    setSaving(true)
    try {
      await api('notes.update', { id: document.id, options: next })
    } catch (error) {
      notifyError(error, 'The processing options could not be saved')
      throw error
    } finally {
      setSaving(false)
    }
  }

  // Mode and kind are saved immediately; unsaved custom instructions stay local until the user saves them.
  const change = (patch: Partial<Pick<NotesProcessingOptions, 'mode' | 'documentKind' | 'marginNotes' | 'redrawDiagrams'>>) => {
    const next = { ...options, ...patch }
    setOptions(next)
    void persist({ ...next, customInstructions: document.options.customInstructions }).catch(() => undefined)
  }

  const run = async (pageIds: string[] | undefined, reprocess: boolean) => {
    setStarting(true)
    try {
      // The prompt shown in the preview must be the one that is executed.
      if (options.customInstructions !== document.options.customInstructions) await persist(options)
      const { queued } = await api('notes.process', { documentId: document.id, pageIds, reprocess })
      if (queued === 0) toast.info('Nothing to process', { description: 'These pages are already processed or already in the queue.' })
      else toast.success(`${plural(queued, 'page')} sent for processing`, { description: 'Pages that were never analysed are analysed first.' })
    } catch (error) {
      notifyError(error)
    } finally {
      setStarting(false)
    }
  }

  if (pages.length === 0) {
    return (
      <EmptyState
        icon={Sparkles}
        title="Import pages first"
        description="There is nothing to process yet. Add the photos or scans of your notes in the Pages step."
        action={<Button variant="primary" onClick={() => onNavigate('pages')}>Go to Pages</Button>}
      />
    )
  }

  return (
    <div className="flex h-full">
      <PageRail pages={pages} selectedId={selected?.id ?? null} onSelect={setSelectedId} />

      {selected && (
        <ImageViewer
          className="min-w-0 flex-1"
          src={mediaUrl('page', selected.id, selected.updatedAt)}
          alt={`Page ${selectedIndex + 1}`}
          rotation={selected.rotation}
          toolbarStart={
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate">
                <span className="font-medium text-foreground">Source · page {selectedIndex + 1} of {pages.length}</span> · {selected.originalFileName}
              </span>
              {selected.analysis ? <Badge tone="primary">Analysed</Badge> : <Badge>Not analysed</Badge>}
            </span>
          }
        />
      )}

      <aside className="flex w-[46%] max-w-[640px] min-w-[380px] shrink-0 flex-col border-l border-border bg-background">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {!ai && (
            <div className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-3 text-[13px] text-warning">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-medium">No AI provider is configured.</p>
                <p className="mt-0.5">
                  You can prepare everything here, but processing needs an API key and a model.{' '}
                  <Link to="/settings/ai" className="font-medium underline">
                    Open AI Configuration
                  </Link>
                </p>
              </div>
            </div>
          )}

          <Card>
            <CardHeader title="Processing mode" description="How far the AI may go beyond a literal transcription. Saved for this document." />
            <div className="border-t border-border p-5">
              <ModeSelector
                mode={options.mode}
                documentKind={options.documentKind}
                marginNotes={options.marginNotes}
                redrawDiagrams={options.redrawDiagrams}
                disabled={saving}
                onModeChange={(mode) => change({ mode })}
                onKindChange={(documentKind) => change({ documentKind })}
                onMarginNotesChange={(marginNotes) => change({ marginNotes })}
                onRedrawDiagramsChange={(redrawDiagrams) => change({ redrawDiagrams })}
              />
            </div>
          </Card>

          <Card>
            <CardHeader
              title="AI prompt preview"
              description={`Exactly what will be sent for page ${selectedIndex + 1}, including the context from the analysis${selected?.analysis ? '' : ' (this page is not analysed yet)'}.`}
            />
            <div className="border-t border-border p-5">
              {prompt.data ? (
              <PromptPanel
                prompt={prompt.data}
                customInstructions={options.customInstructions}
                savedInstructions={document.options.customInstructions}
                onChange={(customInstructions) => setOptions((current) => ({ ...current, customInstructions }))}
                onSave={() => void persist(options).then(() => toast.success('Instructions saved for this document')).catch(() => undefined)}
                saving={saving}
              />
              ) : (
                <Skeleton className="h-48 w-full" />
              )}
            </div>
          </Card>
        </div>

        <div className="shrink-0 space-y-2.5 border-t border-border bg-card p-4">
          {active.length > 0 && pipeline && (
            <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
              <span className="text-primary">{plural(active.length, 'page')} in progress</span>
              {pipeline.activeJobs.slice(0, 3).map((job, index) => (
                <span key={index}>
                  {stageLabel(job.stage)} · {job.label}
                </span>
              ))}
              <span className="ml-auto tabular-nums">
                {processed.length} / {pages.length} processed
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={!ai || pending.length === 0} loading={starting} onClick={() => void run(undefined, false)}>
              <Play /> {pending.length > 0 ? `Process ${plural(pending.length, 'page')}` : 'All pages processed'}
            </Button>
            {selected && (
              <Button
                disabled={!ai || starting || selected.status === 'queued' || selected.status === 'processing'}
                onClick={() => (selected.content !== null && selected.content !== selected.extractedContent ? setConfirmPage(true) : void run([selected.id], true))}
              >
                <RefreshCw /> {selected.content !== null ? 'Reprocess' : 'Process'} this page
              </Button>
            )}
            {processed.length > 0 && (
              <Button variant="ghost" disabled={!ai || starting} onClick={() => setConfirmAll(true)}>
                Reprocess all
              </Button>
            )}
            {processed.length > 0 && (
              <Button variant="subtle" className="ml-auto" onClick={() => onNavigate('review', selected?.id)}>
                Review <ArrowRight />
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Each page is one request{notAnalysed > 0 ? ` (plus one analysis request for each of the ${notAnalysed} pages not analysed yet)` : ''}; the quota of your provider applies.
          </p>
          {selected?.status === 'failed' && selected.error && <p className="text-xs text-destructive">Page {selectedIndex + 1}: {selected.error}</p>}
        </div>
      </aside>

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Reprocess every page?"
        confirmLabel="Reprocess all pages"
        destructive={false}
        description="All pages will be sent to the AI again with the current mode and instructions. Manual corrections made to the transcriptions will be replaced by the new results."
        onConfirm={() => run(undefined, true)}
      />
      <ConfirmDialog
        open={confirmPage}
        onOpenChange={setConfirmPage}
        title={`Reprocess page ${selectedIndex + 1}?`}
        confirmLabel="Reprocess page"
        destructive={false}
        description="You corrected this page by hand. Reprocessing replaces your corrections with a new AI transcription."
        onConfirm={() => (selected ? run([selected.id], true) : undefined)}
      />
    </div>
  )
}
