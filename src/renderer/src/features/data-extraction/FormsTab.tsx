import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, Plus, Sparkles, X } from 'lucide-react'
import type { ExtractionProject, FormDocument } from '@shared/types'
import { api, errorMessage, notifyError } from '@/lib/api'
import { useAISettings, useActiveAI } from '@/lib/queries'
import { plural } from '@/lib/utils'
import { Button, ErrorState, Progress, Skeleton, Spinner } from '@/components/ui/primitives'
import { Checkbox, ConfirmDialog } from '@/components/ui/overlays'
import { DropArea, Dropzone, useFilePicker } from '@/components/Dropzone'
import { FormViewerDialog } from './FormPageViewer'
import { FormsTable } from './FormsTable'
import { useForms } from './queries'
import { useFormImport, type RejectedFile } from './useFormImport'

function Banner({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-[13px] text-foreground">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      <p className="min-w-0">{children}</p>
    </div>
  )
}

const linkClass = 'font-medium text-primary hover:underline'

function RejectedList({ items, onDismiss }: { items: RejectedFile[]; onDismiss: () => void }) {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive-soft px-4 py-3 text-[13px]" role="alert">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-destructive">{plural(items.length, 'file')} could not be imported</p>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          <X /> Dismiss
        </Button>
      </div>
      <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
        {items.map((item, index) => (
          <li key={index} className="text-foreground">
            <span className="font-medium">{item.name}</span> <span className="text-muted-foreground">— {item.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function FormsTab({ project }: { project: ExtractionProject }) {
  const forms = useForms(project.id)
  const ai = useActiveAI()
  const aiSettings = useAISettings()
  const { importFiles, progress, rejected, dismissRejected } = useFormImport(project.id)
  const [combine, setCombine] = useState(false)
  const [viewing, setViewing] = useState<FormDocument | null>(null)
  const [reextractTarget, setReextractTarget] = useState<FormDocument | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FormDocument | null>(null)
  const [starting, setStarting] = useState(false)

  const importing = progress !== null
  const onFiles = (files: File[]) => void importFiles(files, combine)
  const picker = useFilePicker(onFiles)

  const list = forms.data ?? []
  const pending = list.filter((form) => form.status === 'imported' || form.status === 'failed').length
  const active = list.filter((form) => form.status === 'queued' || form.status === 'processing').length
  const processed = list.filter((form) => form.status === 'processed').length
  const hasFields = project.fields.length > 0
  const aiMissing = aiSettings.isSuccess && ai === null
  const blockedReason = !hasFields ? 'Add fields to the schema first' : ai === null ? 'Configure an AI provider first' : null

  const process = async (formIds?: string[], reprocess = false) => {
    try {
      const { queued } = await api('extraction.process', { projectId: project.id, formIds, reprocess: reprocess || undefined })
      if (queued > 0) toast.success(`${plural(queued, 'form')} queued for extraction`)
      else toast.info('No form was queued', { description: 'These forms are already processed or being processed.' })
    } catch (error) {
      notifyError(error, 'Extraction could not be started')
    }
  }

  const extractAll = async () => {
    setStarting(true)
    await process()
    setStarting(false)
  }

  const deleteForm = async (form: FormDocument) => {
    try {
      await api('extraction.deleteForm', { formId: form.id })
    } catch (error) {
      notifyError(error, 'The form could not be deleted')
    }
  }

  const combineControl = (
    <label className="flex items-center gap-2 text-[13px] text-foreground">
      <Checkbox checked={combine} onCheckedChange={setCombine} disabled={importing} aria-label="Combine selected images into one multi-page form" />
      <span>Combine selected images into one multi-page form</span>
      <span className="text-xs text-muted-foreground">(pages ordered by file name)</span>
    </label>
  )

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
      <div className="flex flex-col gap-4">
        {!hasFields && (
          <Banner>
            This project has no schema fields yet, so there is nothing to extract.{' '}
            <Link to={`/extraction/${project.id}?tab=schema`} className={linkClass}>
              Define the schema
            </Link>
          </Banner>
        )}
        {aiMissing && (
          <Banner>
            No AI provider is configured, so forms cannot be extracted. You can still import forms now.{' '}
            <Link to="/settings/ai" className={linkClass}>
              Open AI settings
            </Link>
          </Banner>
        )}
        {rejected.length > 0 && <RejectedList items={rejected} onDismiss={dismissRejected} />}
        {progress && (
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-[13px]" role="status">
            <Spinner />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-foreground">
                Importing {progress.current} of {progress.total}…
              </p>
              {progress.detail && <p className="truncate text-xs text-muted-foreground">{progress.detail}</p>}
            </div>
            <Progress value={(progress.current - 1) / progress.total} className="w-40" />
          </div>
        )}

        {forms.isPending ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((item) => (
              <Skeleton key={item} className="h-14 rounded-xl" />
            ))}
          </div>
        ) : forms.isError ? (
          <ErrorState message={errorMessage(forms.error)} onRetry={() => void forms.refetch()} />
        ) : list.length === 0 ? (
          <>
            <Dropzone
              onFiles={onFiles}
              disabled={importing}
              title="Drag & drop the filled-in forms here"
              hint="JPG, PNG, WEBP or PDF — up to 50 MB per file. Each file becomes one form; a PDF keeps all its pages."
            />
            {combineControl}
          </>
        ) : (
          <DropArea onFiles={onFiles} disabled={importing} className="flex flex-col gap-3">
            {picker.input}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-[13px] text-muted-foreground">
                {plural(list.length, 'form')} · {processed} processed
              </span>
              {combineControl}
              <div className="ml-auto flex items-center gap-2">
                <Button onClick={picker.open} disabled={importing}>
                  <Plus /> Add forms
                </Button>
                <Button
                  variant="primary"
                  onClick={extractAll}
                  loading={starting}
                  disabled={pending === 0 || blockedReason !== null}
                  title={blockedReason ?? undefined}
                >
                  {!starting && <Sparkles />}
                  {pending === 0 ? 'No unprocessed forms' : `Extract ${plural(pending, 'unprocessed form')}`}
                </Button>
              </div>
            </div>
            {active > 0 && (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-[13px]" role="status">
                <Spinner />
                <span className="whitespace-nowrap text-foreground">
                  Extracting — {plural(active, 'form')} queued or in progress
                </span>
                <Progress value={(list.length - active - pending) / list.length} className="flex-1" />
                <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                  {processed} of {list.length} processed
                </span>
              </div>
            )}
            <FormsTable
              forms={list}
              extractBlockedReason={blockedReason}
              onView={setViewing}
              onExtract={(form) => (form.status === 'processed' ? setReextractTarget(form) : void process([form.id]))}
              onDelete={setDeleteTarget}
            />
          </DropArea>
        )}
      </div>

      <FormViewerDialog form={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        open={reextractTarget !== null}
        onOpenChange={(open) => !open && setReextractTarget(null)}
        title="Re-extract this form?"
        description={
          reextractTarget && (
            <>
              The AI will read "{reextractTarget.originalFileName}" again and replace its record. Manual corrections and confirmations made
              on that record will be overwritten.
            </>
          )
        }
        confirmLabel="Re-extract"
        onConfirm={() => (reextractTarget ? process([reextractTarget.id], true) : undefined)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this form?"
        description={
          deleteTarget && (
            <>
              "{deleteTarget.originalFileName}" and its stored page images will be deleted. A record already extracted from it is kept,
              without a source to verify against.
            </>
          )
        }
        confirmLabel="Delete form"
        onConfirm={() => (deleteTarget ? deleteForm(deleteTarget) : undefined)}
      />
    </div>
  )
}
