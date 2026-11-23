import { ArrowDown, ArrowUp, ChevronsUpDown, Eye, Trash2 } from 'lucide-react'
import type { ExtractionRecord, FieldValue, SchemaField } from '@shared/types'
import { FIELD_TYPES } from '@shared/constants'
import { cn } from '@/lib/utils'
import { Badge, Button } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { RecordCell, columnWidth } from './RecordCell'
import type { SortState } from './recordsModel'

const typeLabel = (field: SchemaField) => FIELD_TYPES.find((item) => item.type === field.type)?.label ?? field.type

const headClass = 'sticky top-0 z-20 border-r border-b border-border bg-muted p-0 text-left text-xs font-medium text-muted-foreground'

function ColumnHeader({ field, sort, onSort }: { field: SchemaField; sort: SortState | null; onSort: () => void }) {
  const direction = sort?.key === field.key ? sort.direction : null
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ChevronsUpDown
  return (
    <th className={headClass} aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'}>
      <Tooltip label={`${field.label} · ${typeLabel(field)}${field.required ? ' · required' : ''} — click to sort`}>
        <button
          type="button"
          onClick={onSort}
          className={cn('flex h-9 items-center gap-1.5 px-2.5 text-left -outline-offset-2 hover:text-foreground', columnWidth(field.type))}
        >
          <span className={cn('min-w-0 truncate', direction && 'text-foreground')}>{field.label}</span>
          {field.required && <span className="text-destructive">*</span>}
          <Icon className={cn('ml-auto size-3.5 shrink-0', direction ? 'text-primary' : 'opacity-50')} />
        </button>
      </Tooltip>
    </th>
  )
}

/** The dataset: one row per record, one column per schema field, every value editable in place. */
export function RecordsTable({
  fields,
  records,
  numbers,
  sort,
  onSort,
  onSave,
  onConfirm,
  activeSourceId,
  onViewSource,
  onDelete
}: {
  fields: SchemaField[]
  records: ExtractionRecord[]
  /** Position of each record in the full, unfiltered dataset (1-based). */
  numbers: Map<string, number>
  sort: SortState | null
  onSort: (key: string) => void
  onSave: (recordId: string, key: string, value: FieldValue) => Promise<void>
  onConfirm: (recordId: string, key: string) => Promise<void>
  activeSourceId: string | null
  onViewSource: (record: ExtractionRecord) => void
  onDelete: (record: ExtractionRecord) => void
}) {
  return (
    <table className="border-separate border-spacing-0 text-[13px]">
      <thead>
        <tr>
          <th className={cn(headClass, 'left-0 z-30 px-2.5')}>
            <div className="flex h-9 w-24 items-center">Record</div>
          </th>
          {fields.map((field) => (
            <ColumnHeader key={field.id} field={field} sort={sort} onSort={() => onSort(field.key)} />
          ))}
          <th className={cn(headClass, 'border-r-0 px-2.5')}>
            <div className="flex h-9 w-16 items-center justify-end">Actions</div>
          </th>
        </tr>
      </thead>
      <tbody>
        {records.map((record) => (
          <tr key={record.id}>
            <td
              className={cn(
                'sticky left-0 z-10 border-r border-b border-border px-2.5 align-top',
                activeSourceId === record.id ? 'bg-accent' : 'bg-card'
              )}
            >
              <div className="flex h-9 w-24 items-center gap-2">
                <span className="tabular-nums text-muted-foreground">{numbers.get(record.id) ?? '–'}</span>
                <Badge tone={record.source === 'ai' ? 'primary' : 'neutral'}>{record.source === 'ai' ? 'AI' : 'Manual'}</Badge>
              </div>
            </td>
            {fields.map((field) => (
              <RecordCell
                key={field.id}
                record={record}
                field={field}
                onSave={(value) => onSave(record.id, field.key, value)}
                onConfirm={() => onConfirm(record.id, field.key)}
              />
            ))}
            <td className="border-b border-border px-1.5 align-top">
              <div className="flex h-9 w-[4.5rem] items-center justify-end gap-0.5">
                {record.formDocumentId && (
                  <Tooltip label="View source form">
                    <Button
                      variant={activeSourceId === record.id ? 'subtle' : 'ghost'}
                      size="icon-sm"
                      aria-label="View source form"
                      onClick={() => onViewSource(record)}
                    >
                      <Eye />
                    </Button>
                  </Tooltip>
                )}
                <Tooltip label="Delete record">
                  <Button variant="destructive-ghost" size="icon-sm" aria-label="Delete record" onClick={() => onDelete(record)}>
                    <Trash2 />
                  </Button>
                </Tooltip>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
