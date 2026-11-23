import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CircleStop, Download, ExternalLink, FileCheck, PenLine, RotateCcw, Save, StickyNote, WandSparkles } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentVersion, PipelineStatus } from '@shared/types'
import { conversionProgress, type ConversionProgress } from '@core/notes/conversion-progress'
import { api, notifyError } from '@/lib/api'
import { plural } from '@/lib/utils'
import { Button, ErrorState, Page, Skeleton, Spinner } from '@/components/ui/primitives'
import { useDocument, usePages, useVersions } from '@/features/notes-documents/hooks'
import { PdfPreview } from '@/features/notes-documents/PdfPreview'
import { exportVersion, openVersion } from '@/features/notes-documents/VersionList'
import { ProgressPanel } from './ProgressPanel'

const isRunning = (status: PipelineStatus | undefined) =>
  !!status && (status.activeJobs.length > 0 || status.conversion?.state === 'transcribing' || status.conversion?.state === 'generating')

/** Pipeline status, polled every second while the conversion runs so the percentage moves with each page's stage. */
const useConversionStatus = (documentId: string) =>
  useQuery({
    queryKey: ['notes', documentId, 'pipeline'],
    queryFn: () => api('notes.pipelineStatus', { documentId }),
    refetchInterval: (query) => (isRunning(query.state.data) ? 1000 : false)
  })

function describe(progress: ConversionProgress): { title: string; detail: string } {
  switch (progress.phase) {
    case 'transcribing':
      return {
        title: 'The AI is transcribing your pages',
        detail: `${progress.transcribed} of ${plural(progress.total, 'page')} transcribed${progress.failed ? ` · ${progress.failed} failed` : ''}`
      }
    case 'generating':
      return { title: 'Building the final PDF', detail: `All ${plural(progress.total, 'page')} transcribed — assembling them in order.` }
    case 'done':
      return { title: 'Your PDF is ready', detail: `${plural(progress.total, 'page')} converted into one document.` }
    case 'failed':
      return { title: 'The conversion stopped', detail: `${progress.transcribed} of ${plural(progress.total, 'page')} transcribed.` }
    case 'interrupted':
      return { title: 'The conversion was interrupted', detail: `${progress.transcribed} of ${plural(progress.total, 'page')} transcribed. Resume to finish the remaining pages and build the PDF.` }
  }
}

/** The finished PDF, shown in full with the actions to open, save or refine it. */
function Result({ documentId, version, onAnother }: { documentId: string; version: DocumentVersion; onAnother: () => void }) {
  const navigate = useNavigate()
  // Not under the 'notes' scope: the bytes of a version never change, so they must not be refetched on every event.
  const file = useQuery({ queryKey: ['version-file', version.id], queryFn: () => api('notes.readVersionFile', { versionId: version.id }), staleTime: Infinity })
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-5 py-2.5">
        <FileCheck className="size-4 text-success" />
        <span className="mr-auto text-[13px] text-foreground">
          <span className="font-medium">Version {version.versionNumber}</span> · {plural(version.pageCount, 'source page')}
        </span>
        <Button size="sm" variant="primary" onClick={() => void openVersion(version)}>
          <ExternalLink /> Open
        </Button>
        <Button size="sm" onClick={() => void exportVersion(version, true)}>
          <Save /> Save a copy…
        </Button>
        <Button size="sm" onClick={() => void exportVersion(version, false)}>
          <Download /> Export
        </Button>
        <Button size="sm" variant="ghost" onClick={() => navigate(`/notes/${documentId}?step=review`)}>
          <PenLine /> Review &amp; edit
        </Button>
        <Button size="sm" variant="ghost" onClick={onAnother}>
          <WandSparkles /> Convert another
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        {file.data ? (
          <PdfPreview data={file.data} />
        ) : file.isError ? (
          <ErrorState message={file.error.message} onRetry={() => void file.refetch()} />
        ) : (
          <div className="flex h-full items-center justify-center bg-canvas">
            <Spinner className="size-6" />
          </div>
        )}
      </div>
    </div>
  )
}

function ConversionScreen({ documentId }: { documentId: string }) {
  const navigate = useNavigate()
  const document = useDocument(documentId)
  const pages = usePages(documentId)
  const versions = useVersions(documentId)
  const status = useConversionStatus(documentId)
  const [busy, setBusy] = useState<'resume' | 'cancel' | null>(null)
  // The percentage never moves backwards while the screen is open (a retried page restarts its own stage).
  const highest = useRef(0)

  if (document.isLoading || pages.isLoading || status.isLoading || versions.isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-7">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    )
  }
  if (document.isError || !document.data || !pages.data || !status.data) {
    return (
      <div>
        <ErrorState message={(document.error ?? pages.error ?? status.error)?.message ?? 'This conversion could not be loaded.'} />
        <Link to="/convert" className="ml-6 text-sm text-primary hover:underline">
          Start a new conversion
        </Link>
      </div>
    )
  }

  const pdfVersions = (versions.data ?? []).filter((version) => version.format === 'pdf')
  const progress = conversionProgress(pages.data, status.data, pdfVersions.length > 0)
  highest.current = Math.max(highest.current, progress.value)
  const { title, detail } = describe(progress)
  const conversion = status.data.conversion
  const version = progress.phase === 'done' ? (pdfVersions.find((item) => item.id === conversion?.versionId) ?? pdfVersions[0]) : undefined

  const resume = async () => {
    setBusy('resume')
    try {
      const { queued } = await api('notes.convert', { documentId })
      toast.success(queued ? `${plural(queued, 'page')} sent to the AI again` : 'Building the PDF')
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const cancel = async () => {
    setBusy('cancel')
    try {
      for (const job of status.data?.activeJobs ?? []) await api('jobs.cancel', { jobId: job.id })
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  if (version) {
    return (
      <Page title={document.data.title} description={detail} className="p-0">
        <Result documentId={documentId} version={version} onAnother={() => navigate('/convert')} />
      </Page>
    )
  }

  if (progress.phase === 'done') {
    // The version list refreshes right after the PDF is saved; show the finished bar meanwhile.
    return (
      <Page title={document.data.title} description="Converting a scan into one PDF">
        <div className="mx-auto max-w-2xl py-6">
          <ProgressPanel value={1} title={title} detail={detail} state="done" />
        </div>
      </Page>
    )
  }

  const stopped = progress.phase === 'failed' || progress.phase === 'interrupted'
  return (
    <Page title={document.data.title} description="Converting a scan into one PDF">
      <div className="mx-auto max-w-2xl space-y-3 py-6">
        <ProgressPanel value={highest.current} title={title} detail={detail} state={stopped ? 'failed' : 'running'}>
          {stopped && conversion?.error && <p className="mb-4 text-[13px] text-destructive">{conversion.error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {stopped ? (
              <>
                <Button variant="primary" loading={busy === 'resume'} onClick={() => void resume()}>
                  <RotateCcw /> Resume the conversion
                </Button>
                <Button variant="ghost" onClick={() => navigate(`/notes/${documentId}?step=process`)}>
                  Open the pages
                </Button>
              </>
            ) : (
              <Button loading={busy === 'cancel'} disabled={status.data.activeJobs.length === 0} onClick={() => void cancel()}>
                <CircleStop /> Stop
              </Button>
            )}
          </div>
        </ProgressPanel>
        {document.data.options.marginNotes && (
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <StickyNote className="size-3.5 text-warning" /> Notes written in the margins are summarised at the end of each page.
          </p>
        )}
        {!stopped && <p className="text-center text-xs text-muted-foreground">You can leave this screen: the conversion continues in the background.</p>}
      </div>
    </Page>
  )
}

/** Follows one conversion: a single percentage while it runs, then the finished PDF. */
export function ConversionView() {
  const { documentId = '' } = useParams()
  // A fresh screen per document, so the "never backwards" percentage does not carry over.
  return <ConversionScreen key={documentId} documentId={documentId} />
}
