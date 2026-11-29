import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, CircleStop, Download, Eye, EyeOff, FileText, Library, PenLine, RotateCcw, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentVersion, PipelineStatus } from '@shared/types'
import { transformDisplay } from '@core/notes/conversion-progress'
import { api, notifyError } from '@/lib/api'
import { Badge, Button, Card, ErrorState, Page, Skeleton, Spinner } from '@/components/ui/primitives'
import { useDocument, useVersions } from '@/features/notes-documents/hooks'
import { PdfPreview } from '@/features/notes-documents/PdfPreview'
import { exportVersion, openVersion } from '@/features/notes-documents/VersionList'
import { TransformPanel } from './TransformPanel'

const isRunning = (status: PipelineStatus | undefined) => !!status && (status.activeJobs.length > 0 || status.conversion?.state === 'running')

/**
 * The transformation status from the backend job. Job events refresh it as they happen (see connectEvents); polling
 * every second while it runs is the fallback, so the screen recovers the real state after navigation or a restart.
 */
const useTransformStatus = (documentId: string) =>
  useQuery({
    queryKey: ['notes', documentId, 'pipeline'],
    queryFn: () => api('notes.pipelineStatus', { documentId }),
    refetchInterval: (query) => (isRunning(query.state.data) ? 1000 : false)
  })

/** Completion: the one finished PDF, with download, open, preview and the way back to the library. */
function Completed({ title, version, documentId }: { title: string; version: DocumentVersion; documentId: string }) {
  const navigate = useNavigate()
  const [preview, setPreview] = useState(false)
  // Not under the 'notes' scope: the bytes of a version never change, so they are not refetched on every event.
  const file = useQuery({ queryKey: ['version-file', version.id], queryFn: () => api('notes.readVersionFile', { versionId: version.id }), staleTime: Infinity, enabled: preview })
  return (
    <div className="space-y-4">
      <Card className="flex flex-col items-center px-8 pt-9 pb-8 text-center animate-fade-in">
        <span className="flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
          <CheckCircle2 className="size-7" />
        </span>
        <p className="mt-4 text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">Scantra AI</p>
        <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-foreground">Your document is ready!</h2>
        <p className="mt-2 flex items-center gap-1.5 text-[13px] font-medium text-foreground">
          <FileText className="size-4 text-muted-foreground" /> {title}
        </p>
        <Badge tone="success" className="mt-3">
          Transformation completed · one PDF, validated
        </Badge>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" onClick={() => void exportVersion(version, true)}>
            <Download /> Download PDF
          </Button>
          <Button onClick={() => void openVersion(version)}>
            <ExternalLink /> Open
          </Button>
          <Button onClick={() => setPreview((value) => !value)}>
            {preview ? <EyeOff /> : <Eye />} {preview ? 'Hide preview' : 'Preview'}
          </Button>
          <Button variant="ghost" onClick={() => navigate('/notes')}>
            <Library /> Back to the library
          </Button>
        </div>
        <button className="mt-4 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => navigate(`/notes/${documentId}?step=review`)}>
          <PenLine className="size-3.5" /> Review or edit the reconstructed text
        </button>
      </Card>
      {preview && (
        <Card className="h-[70vh] overflow-hidden">
          {file.data ? (
            <PdfPreview data={file.data} />
          ) : file.isError ? (
            <ErrorState message={file.error.message} onRetry={() => void file.refetch()} />
          ) : (
            <div className="flex h-full items-center justify-center bg-canvas">
              <Spinner className="size-6" />
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

function TransformScreen({ documentId }: { documentId: string }) {
  const navigate = useNavigate()
  const document = useDocument(documentId)
  const versions = useVersions(documentId)
  const status = useTransformStatus(documentId)
  const [busy, setBusy] = useState<'resume' | 'stop' | null>(null)
  const [tick, setTick] = useState(0)
  // The percentage never moves backwards on screen, even between two refreshes.
  const highest = useRef(0)

  const running = status.data?.conversion?.state === 'running'
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setTick((value) => value + 1), 3500)
    return () => window.clearInterval(timer)
  }, [running])

  if (document.isLoading || status.isLoading || versions.isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-7">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    )
  }
  if (document.isError || !document.data || !status.data) {
    return (
      <div>
        <ErrorState message={(document.error ?? status.error)?.message ?? 'This transformation could not be loaded.'} />
        <Link to="/convert" className="ml-6 text-sm text-primary hover:underline">
          Start a new transformation
        </Link>
      </div>
    )
  }

  const conversion = status.data.conversion
  const display = transformDisplay(conversion, tick)
  if (display.phase === 'running') highest.current = Math.max(highest.current, display.value)
  const title = document.data.title
  const version = display.phase === 'done' ? (versions.data ?? []).find((item) => item.id === conversion?.versionId) : undefined

  const resume = async () => {
    setBusy('resume')
    try {
      await api('notes.convert', { documentId })
      toast.success('Transformation resumed', { description: 'Pages already reconstructed are reused; only what is missing is processed.' })
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const stop = async () => {
    if (!conversion) return
    setBusy('stop')
    try {
      await api('jobs.cancel', { jobId: conversion.jobId })
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  let content
  if (display.phase === 'none') {
    content = (
      <TransformPanel documentName={title} value={0} message="This document has not been transformed yet." state="stopped">
        <Button variant="primary" loading={busy === 'resume'} onClick={() => void resume()}>
          <RotateCcw /> Start the transformation
        </Button>
      </TransformPanel>
    )
  } else if (display.phase === 'done') {
    content = version ? (
      <Completed title={title} version={version} documentId={documentId} />
    ) : (
      <TransformPanel documentName={title} value={1} message="Your document is ready!" />
    )
  } else if (display.phase === 'running') {
    content = (
      <TransformPanel documentName={title} value={highest.current} message={display.message}>
        <Button variant="ghost" loading={busy === 'stop'} onClick={() => void stop()}>
          <CircleStop /> Stop
        </Button>
      </TransformPanel>
    )
  } else {
    content = (
      <TransformPanel documentName={title} value={display.value} message={display.message} state="stopped">
        <Button variant="primary" loading={busy === 'resume'} onClick={() => void resume()}>
          <RotateCcw /> Resume the transformation
        </Button>
        <Button variant="ghost" onClick={() => navigate(`/notes/${documentId}?step=pages`)}>
          Open the source pages
        </Button>
      </TransformPanel>
    )
  }

  return (
    <Page
      title="Convert a scan"
      description={
        display.phase === 'done'
          ? 'Transformation completed.'
          : display.phase === 'running'
            ? 'You can leave this screen: the transformation continues in the background.'
            : 'Resuming reuses every page already reconstructed.'
      }
    >
      <div className="mx-auto max-w-2xl py-4">{content}</div>
    </Page>
  )
}

/** Follows one document transformation: one percentage while it runs, then the finished PDF. */
export function ConversionView() {
  const { documentId = '' } = useParams()
  // A fresh screen per document, so the "never backwards" percentage does not carry over.
  return <TransformScreen key={documentId} documentId={documentId} />
}
