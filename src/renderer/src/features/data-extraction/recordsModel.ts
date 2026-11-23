import type { ExtractionRecord, FieldStatus, FieldValue, SchemaField } from '@shared/types'
import { formatValue } from '@core/extraction/analytics'
import { isEmptyValue } from '@core/extraction/validation'

export type StatusFilter = 'all' | 'issues' | 'needs_review' | 'invalid' | 'missing'

export const STATUS_FILTER_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All records' },
  { value: 'issues', label: 'Has issues' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'invalid', label: 'Invalid' },
  { value: 'missing', label: 'Missing' }
]

export interface SortState {
  key: string
  direction: 'asc' | 'desc'
}

const statusOf = (record: ExtractionRecord, field: SchemaField): FieldStatus => record.evaluation[field.key]?.status ?? 'valid'

/** Number of cells that are not valid (needs review, missing or invalid) across the given records. */
export function countAttention(records: ExtractionRecord[], fields: SchemaField[]): number {
  let count = 0
  for (const record of records) for (const field of fields) if (statusOf(record, field) !== 'valid') count++
  return count
}

function matchesStatus(record: ExtractionRecord, fields: SchemaField[], filter: StatusFilter): boolean {
  if (filter === 'all') return true
  return fields.some((field) => {
    const status = statusOf(record, field)
    return filter === 'issues' ? status !== 'valid' : status === filter
  })
}

export function filterRecords(records: ExtractionRecord[], fields: SchemaField[], search: string, filter: StatusFilter): ExtractionRecord[] {
  const needle = search.trim().toLowerCase()
  return records.filter(
    (record) =>
      matchesStatus(record, fields, filter) &&
      (needle === '' || fields.some((field) => formatValue(record.values[field.key]).toLowerCase().includes(needle)))
  )
}

function compareValues(a: FieldValue | undefined, b: FieldValue | undefined): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return formatValue(a).localeCompare(formatValue(b), undefined, { numeric: true, sensitivity: 'base' })
}

/** Sorts by one field; records without a value always come last. */
export function sortRecords(records: ExtractionRecord[], sort: SortState | null): ExtractionRecord[] {
  if (!sort) return records
  const factor = sort.direction === 'asc' ? 1 : -1
  return [...records].sort((first, second) => {
    const a = first.values[sort.key]
    const b = second.values[sort.key]
    const emptyA = isEmptyValue(a)
    const emptyB = isEmptyValue(b)
    if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1
    return factor * compareValues(a, b)
  })
}
