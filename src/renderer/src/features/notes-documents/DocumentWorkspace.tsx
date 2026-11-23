import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, FileOutput, History, Images, ListOrdered, Pencil, PenLine, SlidersHorizontal } from 'lucide-react'
import { cn, plural } from '@/lib/utils'
import { Button, ErrorState, Skeleton } from '@/components/ui/primitives'
import { useAnalysis, useDocument, usePages, usePipeline } from './hooks'
import { PagesStep } from './PagesStep'
import { OrderStep } from './OrderStep'
import { ProcessStep } from './ProcessStep'
import { ReviewStep } from './ReviewStep'
import { ExportStep } from './ExportStep'
import { RenameDialog } from './RenameDialog'
import { PromptViewerDialog } from './PromptViewerDialog'
import { ProgressStrip, WorkspaceToolbar } from './WorkspaceToolbar'
import { WorkspaceProvider } from './workspace-context'

const STEPS = [
  { id: 'pages', label: 'Pages', icon: Images },
  { id: 'order', label: 'Analyse & order', icon: ListOrdered },
  { id: 'process', label: 'Process', icon: SlidersHorizontal },
  { id: 'review', label: 'Review & edit', icon: PenLine },
  { id: 'export', label: 'Export', icon: FileOutput }
] as const

export type StepId = (typeof STEPS)[number]['id']

const isStep = (value: string | null): value is StepId => STEPS.some((item) => item.id === value)

/** A notes document opened for work: import pages, analyse their order, process, review the text, export. */
export function DocumentWorkspace() {
  const { documentId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const document = useDocument(documentId)
  const pages = usePages(documentId)
  const pipeline = usePipeline(documentId)
  const analysis = useAnalysis(documentId)
  const [renameOpen, setRenameOpen] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)

  const requested = params.get('step')
  const fallback: StepId = !pages.data?.length ? 'pages' : pages.data.some((page) => page.content !== null) ? 'review' : 'pages'
  const step: StepId = isStep(requested) ? requested : fallback
  const focusPageId = params.get('page')

  const goTo = (next: StepId, pageId?: string) => {
    const nextParams: Record<string, string> = { step: next }
    if (pageId) nextParams.page = pageId
    setParams(nextParams)
  }

  if (document.isLoading || pages.isLoading) {
    return (
      <div className="space-y-4 p-7">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    )
  }
  if (document.isError || pages.isError || !document.data || !pages.data) {
    return (
      <div>
        <ErrorState message={(document.error ?? pages.error)?.message ?? 'This document could not be opened.'} />
        <Link to="/notes" className="ml-6 text-sm text-primary hover:underline">
          Back to documents
        </Link>
      </div>
    )
  }

  const doc = document.data
  const pageList = pages.data
  const processed = pageList.filter((page) => page.status === 'processed').length
  const focusIndex = Math.max(0, pageList.findIndex((page) => page.id === focusPageId))
  const completed: Record<StepId, boolean> = {
    pages: pageList.length > 0,
    order: pageList.length > 0 && pageList.every((page) => page.analysis !== null) && !!analysis.data && !analysis.data.stale,
    process: pageList.length > 0 && processed === pageList.length,
    review: pageList.length > 0 && processed === pageList.length,
    export: doc.versionCount > 0
  }

  return (
    <WorkspaceProvider>
      <div className="flex h-full min-w-0 flex-col">
        <header className="shrink-0 border-b border-border bg-card/60 px-6 pt-3">
          <div className="flex items-start gap-3">
            <Button variant="ghost" size="icon-sm" aria-label="Back to documents" onClick={() => navigate('/notes')}>
              <ArrowLeft />
            </Button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-base font-semibold tracking-tight text-foreground">{doc.title}</h1>
                <Button variant="ghost" size="icon-sm" aria-label="Rename document" onClick={() => setRenameOpen(true)}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="sm" onClick={() => navigate(`/history?project=${encodeURIComponent(doc.id)}`)}>
                  <History /> History
                </Button>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {plural(pageList.length, 'page')} · {processed} processed · {plural(doc.versionCount, 'version')}
              </p>
            </div>
            <WorkspaceToolbar mode={doc.options.mode} pipeline={pipeline.data} onViewPrompt={() => setPromptOpen(true)} onExport={() => goTo('export')} />
          </div>
          <nav className="mt-2 flex items-center gap-1 overflow-x-auto" aria-label="Document steps">
            {STEPS.map((item, index) => {
              const Icon = item.icon
              const active = item.id === step
              return (
                <button
                  key={item.id}
                  onClick={() => goTo(item.id)}
                  className={cn(
                    '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
                    active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
                  )}
                  aria-current={active ? 'step' : undefined}
                >
                  <span
                    className={cn(
                      'flex size-5 items-center justify-center rounded-full text-[11px]',
                      active ? 'bg-primary text-primary-foreground' : completed[item.id] ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {completed[item.id] && !active ? <Check className="size-3" strokeWidth={3} /> : index + 1}
                  </span>
                  <Icon className="size-4" />
                  {item.label}
                </button>
              )
            })}
          </nav>
        </header>

        <ProgressStrip status={pipeline.data} />

        <div className="min-h-0 flex-1">
          {step === 'pages' && <PagesStep document={doc} pages={pageList} onContinue={() => goTo('order')} />}
          {step === 'order' && <OrderStep document={doc} pages={pageList} pipeline={pipeline.data} onNavigate={goTo} />}
          {step === 'process' && <ProcessStep document={doc} pages={pageList} focusPageId={focusPageId} pipeline={pipeline.data} onNavigate={goTo} />}
          {step === 'review' && <ReviewStep document={doc} pages={pageList} focusPageId={focusPageId} onNavigate={goTo} />}
          {step === 'export' && <ExportStep document={doc} pages={pageList} onNavigate={goTo} />}
        </div>

        <RenameDialog document={doc} open={renameOpen} onOpenChange={setRenameOpen} />
        <PromptViewerDialog open={promptOpen} onOpenChange={setPromptOpen} document={doc} pages={pageList} selectedIndex={focusIndex} />
      </div>
    </WorkspaceProvider>
  )
}
