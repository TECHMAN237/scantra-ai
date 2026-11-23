import { useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { ExtractionRecord, FieldStatus, FieldType, FieldValue, SchemaField } from '@shared/types'
import { formatValue } from '@core/extraction/analytics'
import { cn } from '@/lib/utils'
import { Tooltip } from '@/components/ui/overlays'
import { fieldStatusLabel } from '@/components/status'
import { CellEditor } from './CellEditor'

const WIDTHS: Record<FieldType, string> = {
  text: 'w-48',
  long_text: 'w-64',
  number: 'w-32',
  date: 'w-36',
  boolean: 'w-28',
  checkbox: 'w-28',
  single_choice: 'w-44',
  multiple_choice: 'w-56'
}

export const columnWidth = (type: FieldType): string => WIDTHS[type]

const STATUS_STYLES: Record<FieldStatus, string> = {
  valid: '',
  needs_review: 'bg-warning-soft',
  missing: 'outline-1 -outline-offset-3 outline-dashed outline-warning',
  invalid: 'bg-destructive-soft'
}

/** One editable value of the records table. Its look follows the validation status of the value. */
export function RecordCell({
  record,
  field,
  onSave,
  onConfirm
}: {
  record: ExtractionRecord
  field: SchemaField
  /** Persists a new value. Must not reject; failures are reported by the caller. */
  onSave: (value: FieldValue) => Promise<void>
  onConfirm: () => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [pending, setPending] = useState<{ value: FieldValue } | null>(null)
  const [confirming, setConfirming] = useState(false)
  // Guards against a second commit when the editor loses focus while it is being removed.
  const open = useRef(false)

  const evaluation = record.evaluation[field.key]
  const status: FieldStatus = evaluation?.status ?? 'valid'
  const text = formatValue(pending ? pending.value : record.values[field.key])
  const message = status === 'valid' ? null : (evaluation?.message ?? fieldStatusLabel(status))

  const start = () => {
    if (pending) return
    open.current = true
    setEditing(true)
  }
  const cancel = () => {
    if (!open.current) return
    open.current = false
    setEditing(false)
  }
  const commit = async (value: FieldValue) => {
    if (!open.current) return
    open.current = false
    setEditing(false)
    setPending({ value })
    await onSave(value)
    setPending(null)
  }
  const confirm = async () => {
    setConfirming(true)
    await onConfirm()
    setConfirming(false)
  }

  if (editing) {
    return (
      <td className="border-r border-b border-border p-1 align-top">
        <div className={columnWidth(field.type)}>
          <CellEditor field={field} value={record.values[field.key]} onCommit={(value) => void commit(value)} onCancel={cancel} />
        </div>
      </td>
    )
  }

  const display = (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${field.label}: ${text || 'empty'}${message ? ` — ${message}` : ''}. Press Enter to edit.`}
      title={message ? undefined : text || undefined}
      onClick={start}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === 'F2') {
          event.preventDefault()
          start()
        }
      }}
      className={cn(
        'flex min-h-9 cursor-text items-center gap-1 px-2.5 py-1.5 -outline-offset-2 hover:bg-muted/60',
        columnWidth(field.type),
        STATUS_STYLES[status],
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-primary',
        status !== 'valid' && 'hover:brightness-95',
        pending && 'opacity-60'
      )}
    >
      <span
        className={cn(
          'min-w-0 flex-1',
          field.type === 'long_text' ? 'line-clamp-2 break-words' : 'truncate',
          field.type === 'number' && 'text-right tabular-nums',
          !text && 'text-muted-foreground/60'
        )}
      >
        {text || '—'}
      </span>
      {status === 'needs_review' && !pending && (
        <Tooltip label="Confirm this value as correct">
          <button
            type="button"
            aria-label={`Confirm ${field.label}`}
            disabled={confirming}
            onClick={(event) => {
              event.stopPropagation()
              void confirm()
            }}
            className="flex size-5 shrink-0 items-center justify-center rounded border border-warning/40 bg-card text-warning hover:border-warning disabled:opacity-50"
          >
            <Check className="size-3" strokeWidth={3} />
          </button>
        </Tooltip>
      )}
    </div>
  )

  return (
    <td className="border-r border-b border-border p-0 align-top">
      {message ? <Tooltip label={message}>{display}</Tooltip> : display}
    </td>
  )
}
