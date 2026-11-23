import type { ExtractionRecord, FieldStatus, FieldValue, ProjectAnalytics, SchemaField } from '@shared/types'
import { isEmptyValue } from './validation'

/** Computes descriptive statistics from the actual records. No estimation, no sampling. */
export function computeAnalytics(fields: SchemaField[], records: ExtractionRecord[]): ProjectAnalytics {
  const statusCounts: Record<FieldStatus, number> = { valid: 0, needs_review: 0, missing: 0, invalid: 0 }
  for (const record of records) {
    for (const field of fields) {
      const status = record.evaluation[field.key]?.status
      if (status) statusCounts[status]++
    }
  }

  const completion = fields.map((field) => ({
    fieldKey: field.key,
    label: field.label,
    filled: records.filter((record) => !isEmptyValue(record.values[field.key])).length,
    total: records.length
  }))

  const distributions = fields
    .filter((field) => ['single_choice', 'multiple_choice', 'boolean', 'checkbox'].includes(field.type))
    .map((field) => {
      const isBoolean = field.type === 'boolean' || field.type === 'checkbox'
      const options = isBoolean ? ['Yes', 'No'] : field.options
      const counts = new Map(options.map((option) => [option, 0]))
      let answered = 0
      for (const record of records) {
        const value = record.values[field.key]
        if (isEmptyValue(value)) continue
        answered++
        const selected: string[] = isBoolean
          ? typeof value === 'boolean'
            ? [value ? 'Yes' : 'No']
            : []
          : Array.isArray(value)
            ? value
            : [String(value)]
        for (const option of selected) {
          if (counts.has(option)) counts.set(option, (counts.get(option) ?? 0) + 1)
        }
      }
      return {
        fieldKey: field.key,
        label: field.label,
        answered,
        counts: options.map((option) => ({ option, count: counts.get(option) ?? 0 }))
      }
    })

  const numeric = fields
    .filter((field) => field.type === 'number')
    .map((field) => {
      const numbers = records
        .map((record) => record.values[field.key])
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      const sum = numbers.reduce((total, value) => total + value, 0)
      return {
        fieldKey: field.key,
        label: field.label,
        count: numbers.length,
        mean: numbers.length ? sum / numbers.length : 0,
        min: numbers.length ? Math.min(...numbers) : 0,
        max: numbers.length ? Math.max(...numbers) : 0
      }
    })
    .filter((summary) => summary.count > 0)

  return { recordCount: records.length, completion, distributions, numeric, statusCounts }
}

/** Text representation of a value for tables and CSV cells. */
export function formatValue(value: FieldValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.join('; ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function escapeCsvCell(cell: string): string {
  // Neutralise spreadsheet formula injection, then quote when needed.
  const safe = /^[=+\-@\t\r]/.test(cell) && !/^-?\d+([.,]\d+)?$/.test(cell) ? `'${cell}` : cell
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Builds a CSV (RFC 4180, UTF-8 with BOM so Excel detects the encoding). Columns use the schema field labels. */
export function buildCsv(fields: SchemaField[], records: Pick<ExtractionRecord, 'values'>[]): string {
  const lines = [fields.map((field) => escapeCsvCell(field.label)).join(',')]
  for (const record of records) {
    lines.push(fields.map((field) => escapeCsvCell(formatValue(record.values[field.key]))).join(','))
  }
  return '﻿' + lines.join('\r\n') + '\r\n'
}
