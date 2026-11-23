import { Copy, Eye, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { FormDocument } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { formatBytes, formatDate } from '@/lib/utils'
import { Badge, Button, Card } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { ItemStatusBadge } from '@/components/status'

const headClass = 'sticky top-0 z-10 border-b border-border bg-muted px-3 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap'
const cellClass = 'border-b border-border px-3 py-2 align-middle'

function FormRow({
  form,
  duplicateOf,
  extractBlockedReason,
  onView,
  onExtract,
  onDelete
}: {
  form: FormDocument
  duplicateOf: FormDocument | undefined
  extractBlockedReason: string | null
  onView: () => void
  onExtract: () => void
  onDelete: () => void
}) {
  const active = form.status === 'queued' || form.status === 'processing'
  const processed = form.status === 'processed'
  const extractLabel = extractBlockedReason ?? (active ? 'Extraction in progress' : processed ? 'Re-extract' : form.status === 'failed' ? 'Retry extraction' : 'Extract')

  return (
    <tr className="group hover:bg-muted/50">
      <td className={`${cellClass} w-16`}>
        <button
          type="button"
          onClick={onView}
          aria-label={`View ${form.originalFileName}`}
          className="flex h-12 w-10 items-center justify-center overflow-hidden rounded-md border border-border bg-canvas"
        >
          {form.pages[0] && <img src={mediaUrl('form-thumb', form.pages[0].id)} alt="" loading="lazy" className="size-full object-cover" />}
        </button>
      </td>
      <td className={`${cellClass} max-w-0`}>
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-foreground" title={form.originalFileName}>
            {form.originalFileName}
          </span>
          {form.duplicateOfFormId && (
            <Tooltip label={duplicateOf ? `Same content as "${duplicateOf.originalFileName}"` : 'Same content as a form imported earlier'}>
              <Badge tone="warning" className="shrink-0">
                <Copy /> Possible duplicate
              </Badge>
            </Tooltip>
          )}
        </div>
        {form.status === 'failed' && form.error ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-destructive">{form.error}</p>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground">Imported {formatDate(form.createdAt)}</p>
        )}
      </td>
      <td className={`${cellClass} w-20 text-right tabular-nums text-muted-foreground`}>{form.pages.length}</td>
      <td className={`${cellClass} w-24 text-right whitespace-nowrap tabular-nums text-muted-foreground`}>{formatBytes(form.size)}</td>
      <td className={`${cellClass} w-36`}>
        <ItemStatusBadge status={form.status} />
      </td>
      <td className={`${cellClass} w-32`}>
        <div className="flex items-center justify-end gap-0.5">
          <Tooltip label="View">
            <Button variant="ghost" size="icon-sm" aria-label="View form" onClick={onView}>
              <Eye />
            </Button>
          </Tooltip>
          <Tooltip label={extractLabel}>
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={processed ? 'Re-extract form' : 'Extract form'}
                disabled={active || extractBlockedReason !== null}
                onClick={onExtract}
              >
                {processed || form.status === 'failed' ? <RefreshCw /> : <Sparkles />}
              </Button>
            </span>
          </Tooltip>
          <Tooltip label="Delete">
            <Button variant="destructive-ghost" size="icon-sm" aria-label="Delete form" onClick={onDelete}>
              <Trash2 />
            </Button>
          </Tooltip>
        </div>
      </td>
    </tr>
  )
}

export function FormsTable({
  forms,
  extractBlockedReason,
  onView,
  onExtract,
  onDelete
}: {
  forms: FormDocument[]
  /** Why extraction cannot be started (AI not configured, empty schema), or null when it can. */
  extractBlockedReason: string | null
  onView: (form: FormDocument) => void
  onExtract: (form: FormDocument) => void
  onDelete: (form: FormDocument) => void
}) {
  const byId = new Map(forms.map((form) => [form.id, form]))
  return (
    <Card className="overflow-hidden">
      <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
        <thead>
          <tr>
            <th className={`${headClass} w-16`}>
              <span className="sr-only">Preview</span>
            </th>
            <th className={headClass}>File</th>
            <th className={`${headClass} w-20 text-right`}>Pages</th>
            <th className={`${headClass} w-24 text-right`}>Size</th>
            <th className={`${headClass} w-36`}>Status</th>
            <th className={`${headClass} w-32 text-right`}>Actions</th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>td]:border-b-0">
          {forms.map((form) => (
            <FormRow
              key={form.id}
              form={form}
              duplicateOf={form.duplicateOfFormId ? byId.get(form.duplicateOfFormId) : undefined}
              extractBlockedReason={extractBlockedReason}
              onView={() => onView(form)}
              onExtract={() => onExtract(form)}
              onDelete={() => onDelete(form)}
            />
          ))}
        </tbody>
      </table>
    </Card>
  )
}
