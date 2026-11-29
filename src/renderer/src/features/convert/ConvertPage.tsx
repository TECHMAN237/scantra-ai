import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, FileText, Image as ImageIcon, Plus, Shapes, StickyNote, WandSparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentKind, ProcessingMode } from '@shared/types'
import { DOCUMENT_KINDS, LANGUAGES, PROCESSING_MODES } from '@shared/constants'
import { importProgress } from '@core/notes/conversion-progress'
import { api, errorMessage } from '@/lib/api'
import { prepareFile } from '@/lib/files'
import { useActiveAI, useGeneralSettings } from '@/lib/queries'
import { formatBytes, plural } from '@/lib/utils'
import { Button, Card, Field, Input, Page } from '@/components/ui/primitives'
import { Select, Switch } from '@/components/ui/overlays'
import { Dropzone, useFilePicker } from '@/components/Dropzone'
import { TransformPanel } from './TransformPanel'

const titleFrom = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 200)

interface ImportState {
  value: number
  label: string
}

/**
 * One-shot conversion: the user drops a scanned PDF (or page images), chooses a few options, and gets back one
 * finished PDF. Pages keep the order they have in the file; the AI never shows them one by one.
 */
export function ConvertPage() {
  const navigate = useNavigate()
  const ai = useActiveAI()
  const general = useGeneralSettings()
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [language, setLanguage] = useState<string | null>(null)
  // A scanned course is reconstructed as a complete academic document by default.
  const [mode, setMode] = useState<ProcessingMode>('academic')
  const [documentKind, setDocumentKind] = useState<DocumentKind>('lecture')
  const [marginNotes, setMarginNotes] = useState(true)
  const [redrawDiagrams, setRedrawDiagrams] = useState(true)
  const [importing, setImporting] = useState<ImportState | null>(null)
  const [failure, setFailure] = useState<{ message: string; documentId: string | null } | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => void (mounted.current = false), [])

  const addFiles = (incoming: File[]) => {
    setFailure(null)
    if (!title.trim() && files.length === 0 && incoming[0]) setTitle(titleFrom(incoming[0].name))
    setFiles((current) => [...current, ...incoming])
  }
  const picker = useFilePicker(addFiles)
  const removeFile = (index: number) => setFiles((current) => current.filter((_, position) => position !== index))

  const start = async () => {
    setFailure(null)
    setImporting({ value: 0, label: 'Creating the document…' })
    let documentId: string | null = null
    try {
      const document = await api('notes.create', { title: title.trim() || titleFrom(files[0].name) || 'Scanned document', description: '', language: language ?? general.data?.defaultLanguage ?? 'auto' })
      documentId = document.id
      await api('notes.update', { id: document.id, options: { mode, documentKind, customInstructions: '', marginNotes, redrawDiagrams } })

      const rejected: string[] = []
      let imported = 0
      const report = (fileIndex: number, withinFile: number, label: string) =>
        mounted.current && setImporting({ value: importProgress((fileIndex + withinFile) / files.length), label })

      for (let index = 0; index < files.length; index++) {
        const file = files[index]
        let prepared
        try {
          // Reading a PDF renders each page to an image: most of the import time, so 70% of this file's share.
          prepared = await prepareFile(file, (done, total) => report(index, (0.7 * done) / total, `Reading ${file.name} — page ${done} of ${total}`))
        } catch (error) {
          rejected.push(`${file.name}: ${errorMessage(error)}`)
          continue
        }
        const pages = prepared.kind === 'image' ? [prepared.file] : prepared.pages
        if (prepared.kind === 'pdf') await api('notes.keepOriginal', { documentId, file: prepared.original })
        for (let page = 0; page < pages.length; page++) {
          const result = await api('notes.importPage', { documentId, file: pages[page] })
          if (result.page) imported++
          else rejected.push(`${pages[page].name}: ${result.rejectedReason ?? 'not imported'}`)
          report(index, 0.7 + (0.3 * (page + 1)) / pages.length, `Importing page ${page + 1} of ${pages.length}`)
        }
      }

      if (imported === 0) {
        await api('notes.delete', { id: documentId }).catch(() => undefined)
        documentId = null
        throw new Error(rejected[0] ?? 'No page could be imported from these files.')
      }
      if (rejected.length) toast.warning(`${plural(rejected.length, 'file')} skipped`, { description: rejected.slice(0, 3).join('\n') })

      mounted.current && setImporting({ value: importProgress(1), label: 'Sending the pages to the AI…' })
      await api('notes.convert', { documentId })
      if (mounted.current) navigate(`/convert/${documentId}`)
      else toast.success(`Conversion of “${document.title}” started`, { action: { label: 'Follow it', onClick: () => navigate(`/convert/${document.id}`) } })
    } catch (error) {
      if (!mounted.current) return
      setImporting(null)
      setFailure({ message: errorMessage(error), documentId })
    }
  }

  if (importing) {
    // The file is read into page images before the backend job starts: the beginning of "preparation".
    return (
      <Page title="Convert a scan" description="Pages are imported in the order they have in the file.">
        <div className="mx-auto max-w-2xl py-4">
          <TransformPanel documentName={files.map((file) => file.name).join(', ')} value={importing.value} message="Preparing your document…" />
        </div>
      </Page>
    )
  }

  return (
    <Page title="Convert a scan" description="Turn a scanned PDF of handwritten notes into one clean PDF, in a single pass.">
      <div className="mx-auto max-w-2xl space-y-4">
        {!ai && (
          <div className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning-soft px-3.5 py-3 text-[13px] text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p>
              Converting needs an AI provider.{' '}
              <Link to="/settings/ai" className="font-medium underline">
                Open AI Configuration
              </Link>
            </p>
          </div>
        )}

        {failure && (
          <div className="rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-3 text-[13px] text-destructive">
            <p className="font-medium">The conversion could not start.</p>
            <p className="mt-0.5">{failure.message}</p>
            {failure.documentId && (
              <Link to={`/notes/${failure.documentId}?step=pages`} className="mt-1 inline-block font-medium underline">
                Open the imported pages
              </Link>
            )}
          </div>
        )}

        {files.length === 0 ? (
          <Dropzone onFiles={addFiles} title="Drop your scanned PDF here" hint="PDF of handwritten pages (or JPG, PNG, WEBP) — up to 50 MB per file. Page order is kept." />
        ) : (
          <Card>
            {picker.input}
            <ul className="divide-y divide-border">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                  {file.name.toLowerCase().endsWith('.pdf') ? <FileText className="size-4 shrink-0 text-primary" /> : <ImageIcon className="size-4 shrink-0 text-primary" />}
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{file.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(file.size)}</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={() => removeFile(index)}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="border-t border-border px-4 py-2">
              <Button variant="ghost" size="sm" onClick={picker.open}>
                <Plus /> Add files after these
              </Button>
            </div>

            <div className="grid gap-4 border-t border-border p-5 sm:grid-cols-2">
              <Field label="Title of the PDF" htmlFor="convert-title" className="sm:col-span-2">
                <Input id="convert-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
              </Field>
              <Field label="Language of the notes">
                <Select value={language ?? general.data?.defaultLanguage ?? 'auto'} onValueChange={setLanguage} options={LANGUAGES.map((item) => ({ value: item.code, label: item.label }))} />
              </Field>
              <Field label="Document kind">
                <Select value={documentKind} onValueChange={setDocumentKind} options={DOCUMENT_KINDS.map((item) => ({ value: item.kind, label: item.label }))} />
              </Field>
              <Field label="How the AI writes the text" className="sm:col-span-2" hint={PROCESSING_MODES.find((item) => item.mode === mode)?.description}>
                <Select value={mode} onValueChange={setMode} options={PROCESSING_MODES.map((item) => ({ value: item.mode, label: item.title }))} />
              </Field>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-background px-3.5 py-3 sm:col-span-2">
                <StickyNote className="mt-0.5 size-4 shrink-0 text-warning" />
                <label htmlFor="convert-margin" className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-foreground">Summarise margin notes</span>
                  <span className="block text-xs text-muted-foreground">
                    The AI looks for small notes written on the sides, between lines or on sticky notes, and summarises them at the end of each page.
                  </span>
                </label>
                <Switch id="convert-margin" checked={marginNotes} onCheckedChange={setMarginNotes} />
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-background px-3.5 py-3 sm:col-span-2">
                <Shapes className="mt-0.5 size-4 shrink-0 text-primary" />
                <label htmlFor="convert-diagrams" className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-foreground">Redraw diagrams</span>
                  <span className="block text-xs text-muted-foreground">
                    Diagrams, charts and figures in the scan are redrawn as clean vector drawings in the PDF, at the place they appear.
                  </span>
                </label>
                <Switch id="convert-diagrams" checked={redrawDiagrams} onCheckedChange={setRedrawDiagrams} />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border bg-muted/30 px-5 py-3.5">
              <p className="mr-auto text-xs text-muted-foreground">One AI request per page, plus one per 8 exercises to verify them. You get one complete PDF.</p>
              <Button onClick={() => setFiles([])}>Clear</Button>
              <Button variant="primary" disabled={!ai} onClick={() => void start()}>
                <WandSparkles /> Transform to PDF
              </Button>
            </div>
          </Card>
        )}
      </div>
    </Page>
  )
}
