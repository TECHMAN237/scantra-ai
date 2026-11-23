import { describe, expect, it } from 'vitest'
import {
  composeDocument,
  findDuplicate,
  findReviewMarkers,
  hashDistance,
  insertIntoOrder,
  isPermutation,
  normalizeNotesOutput
} from '@core/notes/content'
import { buildNotesPrompt } from '@core/processing/notes-prompt'
import { conversionProgress, IMPORT_SHARE, RENDER_SHARE } from '@core/notes/conversion-progress'
import type { PipelineStatus } from '@shared/types'
import { buildExtractionPrompt } from '@core/processing/extraction-prompt'
import {
  coerceValue,
  evaluateField,
  isValidIsoDate,
  parseExtractionOutput,
  slugifyKey,
  validateSchema
} from '@core/extraction/validation'
import { buildCsv, computeAnalytics } from '@core/extraction/analytics'
import { AppError, toAppError } from '@shared/errors'
import type { ExtractionRecord, SchemaField } from '@shared/types'
import { evaluateRecord } from '@core/extraction/validation'

const field = (partial: Partial<SchemaField> & Pick<SchemaField, 'key' | 'type'>): SchemaField => ({
  id: partial.key,
  label: partial.key,
  required: false,
  description: '',
  options: [],
  ...partial
})

describe('notes content', () => {
  it('normalises AI output and strips a wrapping code fence', () => {
    expect(normalizeNotesOutput('```markdown\n# Title\r\n\r\n\r\n\r\nText   \n```')).toBe('# Title\n\nText')
  })

  it('rejects an empty AI answer', () => {
    expect(() => normalizeNotesOutput('   \n ')).toThrowError(AppError)
    try {
      normalizeNotesOutput('')
    } catch (error) {
      expect((error as AppError).code).toBe('INVALID_AI_OUTPUT')
    }
  })

  it('finds uncertainty markers', () => {
    const markers = findReviewMarkers('The [[unclear: mitochondria]] is [[review: diagram of a cell]].')
    expect(markers).toEqual([
      { kind: 'unclear', text: 'mitochondria' },
      { kind: 'review', text: 'diagram of a cell' }
    ])
  })

  it('composes pages in order and skips empty ones', () => {
    expect(composeDocument([{ content: 'A' }, { content: null }, { content: '  ' }, { content: 'B' }])).toBe('A\n\nB')
  })

  it('inserts new pages at the start, in the middle and at the end', () => {
    expect(insertIntoOrder(['a', 'b'], ['x'], 0)).toEqual(['x', 'a', 'b'])
    expect(insertIntoOrder(['a', 'b'], ['x', 'y'], 1)).toEqual(['a', 'x', 'y', 'b'])
    expect(insertIntoOrder(['a', 'b'], ['x'], undefined)).toEqual(['a', 'b', 'x'])
    expect(insertIntoOrder(['a', 'b'], ['x'], 99)).toEqual(['a', 'b', 'x'])
  })

  it('accepts only true permutations as a new order', () => {
    expect(isPermutation(['a', 'b', 'c'], ['c', 'a', 'b'])).toBe(true)
    expect(isPermutation(['a', 'b', 'c'], ['a', 'b'])).toBe(false)
    expect(isPermutation(['a', 'b', 'c'], ['a', 'a', 'b'])).toBe(false)
    expect(isPermutation(['a', 'b', 'c'], ['a', 'b', 'z'])).toBe(false)
  })

  it('detects exact and similar duplicates from fingerprints', () => {
    expect(hashDistance('ff00ff00ff00ff00', 'ff00ff00ff00ff01')).toBe(1)
    const existing = [{ id: 'p1', sha256: 'aaa', phash: 'ff00ff00ff00ff00' }]
    expect(findDuplicate({ sha256: 'aaa', phash: '0000000000000000' }, existing)).toEqual({ id: 'p1', kind: 'exact' })
    expect(findDuplicate({ sha256: 'bbb', phash: 'ff00ff00ff00ff03' }, existing)).toEqual({ id: 'p1', kind: 'similar' })
    expect(findDuplicate({ sha256: 'bbb', phash: '00ff00ff00ff00ff' }, existing)).toBeNull()
  })
})

describe('conversion progress', () => {
  type Job = PipelineStatus['activeJobs'][number]
  const job = (patch: Partial<Job>): Job => ({ id: 'j', kind: 'extract-page', targetId: 'p1', stage: 'extracting', progress: 0.5, label: '', ...patch })
  const conversion = (state: NonNullable<PipelineStatus['conversion']>['state']) => ({ state, startedAt: 1, versionId: null, error: null })

  it('starts after the import share and counts running pages by their stage', () => {
    const pages = [{ id: 'p1', status: 'processing' as const }, { id: 'p2', status: 'processed' as const }, { id: 'p3', status: 'queued' as const }, { id: 'p4', status: 'queued' as const }]
    const progress = conversionProgress(pages, { activeJobs: [job({ targetId: 'p1', progress: 0.5 })], conversion: conversion('transcribing') }, false)
    expect(progress).toMatchObject({ phase: 'transcribing', transcribed: 1, total: 4, failed: 0 })
    expect(progress.value).toBeCloseTo(IMPORT_SHARE + (1 - IMPORT_SHARE - RENDER_SHARE) * (1.5 / 4))
    expect(conversionProgress(pages.map((page) => ({ ...page, status: 'queued' as const })), { activeJobs: [], conversion: conversion('transcribing') }, false).value).toBeCloseTo(IMPORT_SHARE)
  })

  it('reaches the render share while building the PDF, and 100% only when done', () => {
    const pages = [{ id: 'p1', status: 'processed' as const }]
    const building = conversionProgress(pages, { activeJobs: [job({ kind: 'generate-document', targetId: 'd', progress: 0.6 })], conversion: conversion('generating') }, false)
    expect(building.value).toBeGreaterThan(1 - RENDER_SHARE)
    expect(building.value).toBeLessThan(1)
    expect(conversionProgress(pages, { activeJobs: [], conversion: conversion('done') }, true).value).toBe(1)
  })

  it('falls back to page and version state after a restart', () => {
    const done = [{ id: 'p1', status: 'processed' as const }]
    expect(conversionProgress(done, { activeJobs: [], conversion: null }, true).phase).toBe('done')
    expect(conversionProgress(done, { activeJobs: [], conversion: null }, false).phase).toBe('interrupted')
    expect(conversionProgress([{ id: 'p1', status: 'failed' as const }], { activeJobs: [], conversion: null }, true)).toMatchObject({ phase: 'interrupted', failed: 1 })
  })
})

describe('prompt generation', () => {
  const base = { documentTitle: 'Biology', language: 'fr', pageNumber: 2, totalPages: 5 }

  it('reflects the selected mode and custom instructions', () => {
    const prompt = buildNotesPrompt({
      ...base,
      options: { mode: 'enhanced', documentKind: 'math_science', customInstructions: 'Preserve all mathematical formulas.', marginNotes: false, redrawDiagrams: false }
    })
    expect(prompt.operations.map((op) => op.name)).toEqual(['Faithful transcription', 'Language correction', 'Structuring', 'Learning notes'])
    expect(prompt.full).toContain('page 2 of 5')
    expect(prompt.full).toContain('French')
    expect(prompt.full).toContain('mathematics or science')
    expect(prompt.full).toContain('Preserve all mathematical formulas.')
    expect(prompt.system).toContain('Never invent')
    expect(prompt.system).toContain('LaTeX')
    expect(buildNotesPrompt({ ...base, options: { mode: 'faithful', documentKind: 'general', customInstructions: '', marginNotes: false, redrawDiagrams: false } }).operations).toHaveLength(1)
  })

  it('asks for an end-of-page summary of margin annotations only when enabled', () => {
    const options = { mode: 'faithful' as const, documentKind: 'general' as const, customInstructions: '', marginNotes: true, redrawDiagrams: false }
    const prompt = buildNotesPrompt({ ...base, options })
    expect(prompt.operations.map((op) => op.name)).toEqual(['Faithful transcription', 'Margin notes'])
    expect(prompt.full).toContain(':::margin')
    expect(prompt.full).toContain('Omit the block entirely')
    const without = buildNotesPrompt({ ...base, options: { ...options, marginNotes: false, redrawDiagrams: false } })
    expect(without.full).not.toContain(':::margin')
    expect(without.operations.map((op) => op.name)).not.toContain('Margin notes')
  })

  it('is deterministic and changes when options change', () => {
    const options = { mode: 'structure' as const, documentKind: 'general' as const, customInstructions: '', marginNotes: true, redrawDiagrams: false }
    expect(buildNotesPrompt({ ...base, options }).full).toBe(buildNotesPrompt({ ...base, options }).full)
    expect(buildNotesPrompt({ ...base, options }).full).not.toBe(buildNotesPrompt({ ...base, options: { ...options, mode: 'clean' } }).full)
  })

  it('describes every schema field in the extraction prompt', () => {
    const prompt = buildExtractionPrompt({
      projectName: 'Survey',
      pageCount: 2,
      customInstructions: '',
      fields: [
        field({ key: 'age', type: 'number', label: 'Age', required: true }),
        field({ key: 'region', type: 'single_choice', label: 'Region', options: ['Centre', 'Littoral'] })
      ]
    })
    expect(prompt.full).toContain('"age"')
    expect(prompt.full).toContain('"Centre", "Littoral"')
    expect(prompt.full).toContain('2 pages')
    expect(prompt.system).toContain('Never add fields')
  })
})

describe('extraction validation', () => {
  it('validates dates strictly', () => {
    expect(isValidIsoDate('2025-02-28')).toBe(true)
    expect(isValidIsoDate('2025-02-30')).toBe(false)
    expect(isValidIsoDate('28/02/2025')).toBe(false)
  })

  it('coerces values without guessing', () => {
    expect(coerceValue(field({ key: 'n', type: 'number' }), '12,5')).toBe(12.5)
    expect(coerceValue(field({ key: 'n', type: 'number' }), 'twelve')).toBe('twelve')
    expect(coerceValue(field({ key: 'd', type: 'date' }), '5/3/2024')).toBe('2024-03-05')
    expect(coerceValue(field({ key: 'b', type: 'boolean' }), 'Oui')).toBe(true)
    expect(coerceValue(field({ key: 'c', type: 'single_choice', options: ['Male', 'Female'] }), 'female')).toBe('Female')
    expect(coerceValue(field({ key: 'm', type: 'multiple_choice', options: ['A', 'B'] }), 'a; b')).toEqual(['A', 'B'])
    expect(coerceValue(field({ key: 't', type: 'text' }), '   ')).toBeNull()
  })

  it('assigns the four review statuses', () => {
    const required = field({ key: 'name', type: 'text', required: true })
    expect(evaluateField(required, null).status).toBe('missing')
    expect(evaluateField(required, 'Zali').status).toBe('valid')
    expect(evaluateField(field({ key: 'n', type: 'number' }), 'abc').status).toBe('invalid')
    expect(evaluateField(field({ key: 'd', type: 'date' }), '2024-13-01').status).toBe('invalid')
    expect(evaluateField(field({ key: 'c', type: 'single_choice', options: ['A'] }), 'Z').status).toBe('invalid')
    expect(evaluateField(required, 'Zali', { uncertain: true }).status).toBe('needs_review')
    expect(evaluateField(required, 'Zali', { uncertain: true, reviewed: true }).status).toBe('valid')
    expect(evaluateField(field({ key: 'opt', type: 'text' }), null).status).toBe('valid')
  })

  it('restricts AI output to the schema and records uncertainty', () => {
    const fields = [field({ key: 'age', type: 'number' }), field({ key: 'name', type: 'text' })]
    const parsed = parseExtractionOutput(fields, {
      values: { age: '31', invented: 'x' },
      uncertain: ['age'],
      confidence: { name: 0.3, age: 0.9 },
      notes: { age: 'digit partly erased' }
    })
    expect(parsed.values).toEqual({ age: 31, name: null })
    expect(parsed.unexpectedKeys).toEqual(['invented'])
    expect(parsed.meta.age).toEqual({ uncertain: true, confidence: 0.9, note: 'digit partly erased' })
    expect(parsed.meta.name.uncertain).toBe(true)
  })

  it('rejects AI output that is not an object', () => {
    expect(() => parseExtractionOutput([], 'nope')).toThrowError(AppError)
    expect(() => parseExtractionOutput([], [1, 2])).toThrowError(AppError)
  })

  it('creates unique identifiers and validates schemas', () => {
    expect(slugifyKey("Âge de l'enquêté")).toBe('age_de_l_enquete')
    expect(slugifyKey('Age', ['age'])).toBe('age_2')
    expect(slugifyKey('2nd name')).toBe('f_2nd_name')
    expect(validateSchema([field({ key: 'a', type: 'text' }), field({ key: 'a', type: 'text' })])).toHaveLength(1)
    expect(validateSchema([field({ key: 'c', type: 'single_choice', options: ['only'] })])[0]).toContain('at least two options')
    expect(validateSchema([field({ key: 'ok', type: 'single_choice', options: ['a', 'b'] })])).toEqual([])
  })
})

describe('analytics and CSV', () => {
  const fields = [
    field({ key: 'gender', type: 'single_choice', label: 'Gender', options: ['Male', 'Female'] }),
    field({ key: 'age', type: 'number', label: 'Age' }),
    field({ key: 'comment', type: 'text', label: 'Comment, free' })
  ]
  const record = (values: ExtractionRecord['values']): ExtractionRecord => ({
    id: 'r',
    projectId: 'p',
    formDocumentId: null,
    source: 'manual',
    values,
    meta: {},
    evaluation: evaluateRecord(fields, values, {}),
    createdAt: 0,
    updatedAt: 0
  })
  const records = [
    record({ gender: 'Male', age: 24, comment: 'ok' }),
    record({ gender: 'Female', age: 31, comment: null }),
    record({ gender: 'Female', age: null, comment: '=SUM(A1) "quoted"' })
  ]

  it('computes statistics from the actual records', () => {
    const analytics = computeAnalytics(fields, records)
    expect(analytics.recordCount).toBe(3)
    expect(analytics.distributions[0].counts).toEqual([
      { option: 'Male', count: 1 },
      { option: 'Female', count: 2 }
    ])
    expect(analytics.numeric[0]).toMatchObject({ count: 2, mean: 27.5, min: 24, max: 31 })
    expect(analytics.completion.find((item) => item.fieldKey === 'comment')).toMatchObject({ filled: 2, total: 3 })
  })

  it('builds a safe CSV with the questionnaire labels as headers', () => {
    const csv = buildCsv(fields, records)
    const lines = csv.replace('\uFEFF', '').trim().split('\r\n')
    expect(lines[0]).toBe('Gender,Age,"Comment, free"')
    expect(lines[1]).toBe('Male,24,ok')
    expect(lines[3]).toBe('Female,,"\'=SUM(A1) ""quoted"""')
  })
})

describe('error handling', () => {
  it('maps unknown failures to user-safe errors without leaking details', () => {
    const error = toAppError(new Error('SQLITE_BUSY: database is locked at C:\\secret\\path'))
    expect(error.code).toBe('DATABASE')
    expect(error.message).not.toContain('secret')
    expect(toAppError(new Error('ENOSPC: no space left')).code).toBe('STORAGE')
    expect(toAppError('weird').code).toBe('UNKNOWN')
  })
})
