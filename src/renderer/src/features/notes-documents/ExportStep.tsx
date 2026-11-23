import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, FileOutput, FileText, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, DocumentVersion, ExportFormat, NotesDocument, PdfSettings } from '@shared/types'
import { api, ApiError, errorMessage, notifyError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Badge, Button, EmptyState, Spinner } from '@/components/ui/primitives'
import { useContentChecks, useVersions } from './hooks'
import { PdfPreview } from './PdfPreview'
import { ExportSettings } from './ExportSettings'
import { ExportChecks } from './ExportChecks'
import { exportVersion, FormatBadge, openVersion, VersionList } from './VersionList'
import type { StepId } from './DocumentWorkspace'

type PreviewSource = { kind: 'draft' } | { kind: 'version'; version: DocumentVersion }

const FORMATS: { format: ExportFormat; title: string; description: string }[] = [
  { format: 'pdf', title: 'PDF', description: 'Professionally formatted document ready to read, print, or share.' },
  { format: 'docx', title: 'Word (.docx)', description: 'Editable document that you can modify in Microsoft Word or compatible applications.' }
]

/** Step 5: layout settings, pre-export checks, PDF/Word generation, preview and version history. */
export function ExportStep({ document, pages, onNavigate }: { document: NotesDocument; pages: DocumentPage[]; onNavigate: (step: StepId, pageId?: string) => void }) {
  const versions = useVersions(document.id)
  const checks = useContentChecks(document.id)
  const [settings, setSettings] = useState<PdfSettings>(document.pdfSettings)
  const [source, setSource] = useState<PreviewSource>({ kind: 'draft' })
  const [data, setData] = useState<Uint8Array | null>(null)
  const [loading, setLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [generating, setGenerating] = useState<ExportFormat | 'both' | null>(null)
  const [chosen, setChosen] = useState<ExportFormat>('pdf')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestId = useRef(0)

  const contentSignature = pages.map((page) => `${page.id}:${page.updatedAt}`).join('|')
  const hasContent = pages.some((page) => (page.content ?? '').trim().length > 0)

  const loadPreview = useCallback(
    async (target: PreviewSource) => {
      if (target.kind === 'version' && target.version.format !== 'pdf') {
        setData(null)
        setLoading(false)
        return
      }
      const id = ++requestId.current
      setLoading(true)
      setPreviewError(null)
      try {
        const bytes = target.kind === 'draft' ? await api('notes.previewPdf', { documentId: document.id }) : await api('notes.readVersionFile', { versionId: target.version.id })
        if (id === requestId.current) setData(bytes)
      } catch (error) {
        if (id !== requestId.current) return
        setData(null)
        setPreviewError(error instanceof ApiError && error.code === 'VALIDATION' ? null : errorMessage(error))
      } finally {
        if (id === requestId.current) setLoading(false)
      }
    },
    [document.id]
  )

  // Refresh the draft preview when the content changes; version previews are immutable.
  useEffect(() => {
    if (source.kind === 'draft') void loadPreview(source)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentSignature, source, loadPreview])

  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), [])

  const flushSettings = async () => {
    if (!saveTimer.current) return
    clearTimeout(saveTimer.current)
    saveTimer.current = null
    await api('notes.update', { id: document.id, pdfSettings: settings })
  }

  const change = (patch: Partial<PdfSettings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      saveTimer.current = null
      try {
        await api('notes.update', { id: document.id, pdfSettings: next })
        setSource({ kind: 'draft' })
      } catch (error) {
        notifyError(error, 'The export settings could not be saved')
      }
    }, 500)
  }

  const generate = async (formats: ExportFormat[]) => {
    setGenerating(formats.length > 1 ? 'both' : formats[0])
    try {
      await flushSettings()
      let last: DocumentVersion | null = null
      for (const format of formats) {
        const version = await api('notes.generateDocument', { documentId: document.id, format })
        last = version
        toast.success(`${format === 'pdf' ? 'PDF' : 'Word'} version ${version.versionNumber} generated`, {
          action: { label: 'Open', onClick: () => void openVersion(version) }
        })
      }
      if (last) showVersion(last)
    } catch (error) {
      notifyError(error)
    } finally {
      setGenerating(null)
    }
  }

  const showVersion = (version: DocumentVersion) => {
    setSource({ kind: 'version', version })
    void loadPreview({ kind: 'version', version })
  }

  const activeVersion = source.kind === 'version' ? source.version : null

  return (
    <div className="flex h-full">
      <aside className="flex w-[360px] shrink-0 flex-col border-r border-border bg-background">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Format</h2>
            <div role="radiogroup" aria-label="Export format" className="grid grid-cols-2 gap-2">
              {FORMATS.map((item) => (
                <button
                  key={item.format}
                  role="radio"
                  aria-checked={chosen === item.format}
                  onClick={() => setChosen(item.format)}
                  className={cn('rounded-lg border p-2.5 text-left', chosen === item.format ? 'border-primary bg-accent/60 ring-2 ring-primary/20' : 'border-border bg-card hover:border-input')}
                >
                  <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                    {item.format === 'pdf' ? <FileOutput className="size-4" /> : <FileText className="size-4" />} {item.title}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{item.description}</p>
                </button>
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Layout</h2>
            <ExportSettings settings={settings} documentTitle={document.title} onChange={change} />
          </section>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Pre-export checks</h2>
            <ExportChecks checks={checks.data ?? []} pages={pages} loading={checks.isLoading} onNavigate={onNavigate} />
          </section>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Version history</h2>
            <VersionList versions={versions.data ?? []} activeId={activeVersion?.id ?? null} loading={versions.isLoading} onShow={showVersion} />
          </section>
        </div>
        <div className="shrink-0 space-y-2 border-t border-border bg-card p-4">
          <Button variant="primary" className="w-full" loading={generating === chosen} disabled={!hasContent || generating !== null} onClick={() => void generate([chosen])}>
            Generate {chosen === 'pdf' ? 'PDF' : 'Word'}
          </Button>
          <Button className="w-full" loading={generating === 'both'} disabled={!hasContent || generating !== null} onClick={() => void generate(['pdf', 'docx'])}>
            Generate both
          </Button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-4 py-1.5 text-[13px]">
          <span className="font-medium text-foreground">{activeVersion ? `Version ${activeVersion.versionNumber}` : 'Preview of the current content'}</span>
          {activeVersion ? <FormatBadge format={activeVersion.format} /> : <Badge>Not saved as a version</Badge>}
          {loading && <Spinner className="size-3.5" />}
          <div className="ml-auto flex gap-1">
            {activeVersion && (
              <Button size="sm" variant="ghost" onClick={() => setSource({ kind: 'draft' })}>
                Back to current content
              </Button>
            )}
            {!activeVersion && (
              <Button size="sm" variant="ghost" disabled={loading || !hasContent} onClick={() => void loadPreview(source)}>
                <RefreshCw /> Refresh
              </Button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1">
          {activeVersion && activeVersion.format === 'docx' ? (
            <EmptyState
              icon={FileText}
              title={`Word document · version ${activeVersion.versionNumber}`}
              description="Word documents have no preview here. Open it in Word or a compatible application, or export a copy."
              action={
                <>
                  <Button variant="primary" onClick={() => void openVersion(activeVersion)}>
                    <ExternalLink /> Open in Word
                  </Button>
                  <Button onClick={() => void exportVersion(activeVersion, false)}>Export to the exports folder</Button>
                  <Button onClick={() => void exportVersion(activeVersion, true)}>Save a copy…</Button>
                </>
              }
            />
          ) : data ? (
            <PdfPreview data={data} />
          ) : loading ? (
            <div className="flex h-full items-center justify-center bg-canvas">
              <Spinner className="size-6" />
            </div>
          ) : previewError ? (
            <EmptyState icon={AlertTriangle} title="The preview could not be generated" description={previewError} action={<Button onClick={() => void loadPreview(source)}>Try again</Button>} />
          ) : (
            <EmptyState
              icon={FileOutput}
              title="No content to preview yet"
              description="Process at least one page, or type its content in the Review step. The preview will appear here."
              action={<Button variant="primary" onClick={() => onNavigate(pages.length ? 'process' : 'pages')}>{pages.length ? 'Go to processing' : 'Import pages'}</Button>}
            />
          )}
        </div>
      </section>
    </div>
  )
}
