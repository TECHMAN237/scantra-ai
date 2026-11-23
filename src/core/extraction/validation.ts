import type { FieldEvaluation, FieldMeta, FieldValue, SchemaField } from '@shared/types'
import { AppError } from '@shared/errors'

export function isEmptyValue(value: FieldValue | undefined): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const TRUE_WORDS = new Set(['true', 'yes', 'oui', 'y', 'o', '1', 'x', 'checked', 'ticked', 'coché'])
const FALSE_WORDS = new Set(['false', 'no', 'non', 'n', '0', 'unchecked', 'empty'])

function matchOption(options: string[], raw: string): string | null {
  const needle = raw.trim().toLowerCase()
  return options.find((option) => option.trim().toLowerCase() === needle) ?? null
}

/**
 * Coerces a raw value (from the AI or from a text input) to the field's type when this can be done
 * without guessing. Values that cannot be coerced are returned unchanged so validation can flag them.
 */
export function coerceValue(field: SchemaField, raw: unknown): FieldValue {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string' && raw.trim() === '') return null

  switch (field.type) {
    case 'text':
    case 'long_text':
      return typeof raw === 'string' ? raw.trim() : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : null
    case 'number': {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
      if (typeof raw === 'string') {
        const cleaned = raw.trim().replace(/\s/g, '').replace(',', '.')
        return /^-?\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : raw.trim()
      }
      return null
    }
    case 'date': {
      if (typeof raw !== 'string') return null
      const value = raw.trim()
      const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value)
      if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
      return value
    }
    case 'boolean':
    case 'checkbox': {
      if (typeof raw === 'boolean') return raw
      if (typeof raw === 'string') {
        const word = raw.trim().toLowerCase()
        if (TRUE_WORDS.has(word)) return true
        if (FALSE_WORDS.has(word)) return false
        return raw.trim()
      }
      return null
    }
    case 'single_choice': {
      const value = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : raw.map(String)) : raw
      if (Array.isArray(value)) return value
      const text = String(value)
      return matchOption(field.options, text) ?? text.trim()
    }
    case 'multiple_choice': {
      const list = Array.isArray(raw) ? raw : String(raw).split(/[;,]/)
      const values = list.map((item) => String(item).trim()).filter(Boolean)
      return values.map((item) => matchOption(field.options, item) ?? item)
    }
  }
}

/** Deterministic validation of one value against its field definition. */
export function evaluateField(field: SchemaField, value: FieldValue | undefined, meta?: FieldMeta): FieldEvaluation {
  if (isEmptyValue(value)) {
    return field.required
      ? { status: 'missing', message: 'Required field without a value.' }
      : { status: 'valid', message: null }
  }

  const invalid = (message: string): FieldEvaluation => ({ status: 'invalid', message })

  switch (field.type) {
    case 'text':
    case 'long_text':
      if (typeof value !== 'string') return invalid('Expected text.')
      break
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return invalid('Expected a number.')
      break
    case 'date':
      if (typeof value !== 'string' || !isValidIsoDate(value)) return invalid('Expected a valid date (YYYY-MM-DD).')
      break
    case 'boolean':
    case 'checkbox':
      if (typeof value !== 'boolean') return invalid('Expected yes or no.')
      break
    case 'single_choice':
      if (typeof value !== 'string') return invalid('Expected exactly one option.')
      if (!field.options.includes(value)) return invalid(`"${value}" is not one of the allowed options.`)
      break
    case 'multiple_choice': {
      if (!Array.isArray(value)) return invalid('Expected a list of options.')
      const unknown = value.filter((item) => !field.options.includes(item))
      if (unknown.length) return invalid(`Not in the allowed options: ${unknown.join(', ')}.`)
      break
    }
  }

  if (meta?.uncertain && !meta.reviewed) {
    return { status: 'needs_review', message: meta.note || 'The AI was unsure about this value.' }
  }
  return { status: 'valid', message: null }
}

export function evaluateRecord(
  fields: SchemaField[],
  values: Record<string, FieldValue>,
  meta: Record<string, FieldMeta>
): Record<string, FieldEvaluation> {
  const result: Record<string, FieldEvaluation> = {}
  for (const field of fields) result[field.key] = evaluateField(field, values[field.key], meta[field.key])
  return result
}

export interface ParsedExtraction {
  values: Record<string, FieldValue>
  meta: Record<string, FieldMeta>
  /** Keys returned by the AI that are not part of the schema; they are discarded. */
  unexpectedKeys: string[]
}

/**
 * Turns the AI's JSON answer into record values restricted to the schema.
 * Unknown keys are dropped, missing keys become null, values are coerced to the field type.
 */
export function parseExtractionOutput(fields: SchemaField[], output: unknown): ParsedExtraction {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    throw new AppError('INVALID_AI_OUTPUT', 'The AI did not return a JSON object for this form.')
  }
  const root = output as Record<string, unknown>
  const rawValues =
    root.values && typeof root.values === 'object' && !Array.isArray(root.values)
      ? (root.values as Record<string, unknown>)
      : root
  const uncertain = new Set(Array.isArray(root.uncertain) ? root.uncertain.map(String) : [])
  const confidence = (root.confidence && typeof root.confidence === 'object' ? root.confidence : {}) as Record<string, unknown>
  const notes = (root.notes && typeof root.notes === 'object' ? root.notes : {}) as Record<string, unknown>

  const known = new Set(fields.map((field) => field.key))
  const reserved = new Set(['values', 'uncertain', 'confidence', 'notes'])
  const unexpectedKeys = Object.keys(rawValues).filter((key) => !known.has(key) && !reserved.has(key))

  const values: Record<string, FieldValue> = {}
  const meta: Record<string, FieldMeta> = {}
  for (const field of fields) {
    values[field.key] = coerceValue(field, rawValues[field.key])
    const entry: FieldMeta = {}
    if (uncertain.has(field.key)) entry.uncertain = true
    const score = confidence[field.key]
    if (typeof score === 'number' && score >= 0 && score <= 1) {
      entry.confidence = score
      if (score < 0.6) entry.uncertain = true
    }
    const note = notes[field.key]
    if (typeof note === 'string' && note.trim()) entry.note = note.trim().slice(0, 300)
    if (Object.keys(entry).length) meta[field.key] = entry
  }
  return { values, meta, unexpectedKeys }
}

/** Derives a unique, export-safe identifier from a field label. */
export function slugifyKey(label: string, taken: Iterable<string> = []): string {
  const base =
    label
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'f_$1')
      .slice(0, 50) || 'field'
  const used = new Set(taken)
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}_${index}`)) index++
  return `${base}_${index}`
}

/** Checks a schema as a whole. Returns a list of human-readable problems, empty when valid. */
export function validateSchema(fields: SchemaField[]): string[] {
  const problems: string[] = []
  const keys = new Set<string>()
  for (const field of fields) {
    const name = field.label.trim() || field.key
    if (!field.label.trim()) problems.push(`A field has no label (identifier "${field.key}").`)
    if (!/^[a-z][a-z0-9_]*$/.test(field.key)) problems.push(`"${name}": the identifier must use lowercase letters, digits and underscores.`)
    if (keys.has(field.key)) problems.push(`The identifier "${field.key}" is used more than once.`)
    keys.add(field.key)
    if (field.type === 'single_choice' || field.type === 'multiple_choice') {
      const options = field.options.map((option) => option.trim()).filter(Boolean)
      if (options.length < 2) problems.push(`"${name}": choice fields need at least two options.`)
      if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
        problems.push(`"${name}": options must be unique.`)
      }
    }
  }
  return problems
}
