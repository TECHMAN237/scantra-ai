import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileScan, FileText, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import type { NotesDocument } from '@shared/types'
import { LANGUAGES, PROCESSING_MODES } from '@shared/constants'
import { api, notifyError } from '@/lib/api'
import { useGeneralSettings } from '@/lib/queries'
import { formatRelative, plural } from '@/lib/utils'
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Page, Progress, Skeleton, Textarea } from '@/components/ui/primitives'
import { ConfirmDialog, Dialog, Menu, MenuItem, Select } from '@/components/ui/overlays'

function CreateDocumentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const general = useGeneralSettings()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [language, setLanguage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setTitle('')
      setDescription('')
      setLanguage(null)
    }
  }, [open])

  const create = async () => {
    setBusy(true)
    try {
      const document = await api('notes.create', {
        title: title.trim(),
        description: description.trim(),
        language: language ?? general.data?.defaultLanguage ?? 'auto'
      })
      onOpenChange(false)
      navigate(`/notes/${document.id}?step=pages`)
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New document"
      description="Create a document, then import the photos or scans of your handwritten pages."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={create}>
            Create and import pages
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (title.trim()) void create()
        }}
      >
        <Field label="Document title" htmlFor="doc-title">
          <Input id="doc-title" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Operating Systems — Course notes" maxLength={200} />
        </Field>
        <Field label="Description" hint="Optional" htmlFor="doc-description">
          <Textarea id="doc-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} />
        </Field>
        <Field label="Language of the notes" hint="Used to guide the transcription. The creation date is recorded automatically.">
          <Select
            value={language ?? general.data?.defaultLanguage ?? 'auto'}
            onValueChange={setLanguage}
            options={LANGUAGES.map((item) => ({ value: item.code, label: item.label }))}
          />
        </Field>
      </form>
    </Dialog>
  )
}

function DocumentCard({ document, onDelete }: { document: NotesDocument; onDelete: () => void }) {
  const navigate = useNavigate()
  const progress = document.pageCount ? document.processedPageCount / document.pageCount : 0
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => navigate(`/notes/${document.id}`)}
      onKeyDown={(event) => event.key === 'Enter' && navigate(`/notes/${document.id}`)}
      className="group flex cursor-pointer flex-col gap-3 p-4 transition-shadow hover:shadow-lg"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <FileText className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-foreground">{document.title}</h3>
          <p className="truncate text-xs text-muted-foreground">{document.description || `Updated ${formatRelative(document.updatedAt)}`}</p>
        </div>
        <div onClick={(event) => event.stopPropagation()}>
          <Menu
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label="Document actions">
                <MoreHorizontal />
              </Button>
            }
          >
            <MenuItem destructive onSelect={onDelete}>
              <Trash2 /> Delete document
            </MenuItem>
          </Menu>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {document.pageCount === 0 ? 'No pages yet' : `${document.processedPageCount} of ${plural(document.pageCount, 'page')} processed`}
          </span>
          {document.versionCount > 0 && <Badge tone="primary">{plural(document.versionCount, 'version')}</Badge>}
        </div>
        <Progress value={progress} tone={progress === 1 ? 'success' : 'primary'} />
      </div>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Badge>{PROCESSING_MODES.find((item) => item.mode === document.options.mode)?.title ?? document.options.mode}</Badge>
        <span>Updated {formatRelative(document.updatedAt)}</span>
      </div>
    </Card>
  )
}

export function DocumentsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [createOpen, setCreateOpen] = useState(false)
  const [toDelete, setToDelete] = useState<NotesDocument | null>(null)
  const documents = useQuery({ queryKey: ['notes', 'list'], queryFn: () => api('notes.list') })

  useEffect(() => {
    if (params.get('new')) {
      setCreateOpen(true)
      setParams({}, { replace: true })
    }
  }, [params, setParams])

  return (
    <Page
      title="Documents"
      description="Turn handwritten pages into clean, structured PDF documents."
      actions={
        <>
          <Button onClick={() => navigate('/convert')}>
            <FileScan /> Convert a scanned PDF
          </Button>
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus /> New document
          </Button>
        </>
      }
    >
      {documents.isLoading ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : documents.isError ? (
        <ErrorState message={documents.error.message} onRetry={() => void documents.refetch()} />
      ) : documents.data?.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4 animate-fade-in">
          {documents.data.map((document) => (
            <DocumentCard key={document.id} document={document} onDelete={() => setToDelete(document)} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={FileText}
          title="No documents yet"
          description="Create a document, import photos of your notebook pages, and let the AI transcribe them into an editable, well-structured document."
          action={
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus /> New document
            </Button>
          }
        />
      )}

      <CreateDocumentDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete this document?"
        description={
          <>
            “{toDelete?.title}” will be deleted with its imported pages, transcriptions and PDF versions. Files you exported elsewhere are not affected. This cannot be undone.
          </>
        }
        onConfirm={async () => {
          if (!toDelete) return
          await api('notes.delete', { id: toDelete.id }).catch(notifyError)
        }}
      />
    </Page>
  )
}
