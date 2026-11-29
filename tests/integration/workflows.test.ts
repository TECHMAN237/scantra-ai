import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { openDatabase } from '@infra/database/client'
import { AppError } from '@shared/errors'
import type { SchemaField } from '@shared/types'
import { createTestApp, makeImage, MIGRATIONS, type TestApp } from '../helpers'

let app: TestApp

beforeEach(async () => {
  app = await createTestApp()
})
afterEach(async () => {
  await app.dispose()
})

const file = async (name: string, seed = name) => ({ name, data: await makeImage(seed) })

describe('database', () => {
  it('initialises the schema and re-applies migrations safely', async () => {
    const tables = await app.database.client.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    const names = tables.rows.map((row) => String(row.name))
    for (const table of ['notes_documents', 'document_pages', 'document_versions', 'projects', 'questionnaire_fields', 'form_documents', 'extraction_records', 'processing_jobs', 'ai_provider_settings', 'app_settings', 'exports']) {
      expect(names).toContain(table)
    }
    const document = await app.services.notes.create({ title: 'Kept', description: '', language: 'fr' })
    await app.database.close()
    const reopened = await openDatabase(join(app.root, 'database', 'scantra.db'), MIGRATIONS)
    const rows = await reopened.client.execute('SELECT id FROM notes_documents')
    expect(rows.rows.map((row) => row.id)).toEqual([document.id])
    app.database.close = () => reopened.close()
  })
})

describe('AI configuration', () => {
  it('stores the key encrypted and never returns it', async () => {
    const view = await app.services.settings.saveKey('gemini', 'my-secret-api-key-9876')
    expect(JSON.stringify(view)).not.toContain('my-secret-api-key')
    expect(view.providers[0]).toMatchObject({ hasKey: true, keyHint: '9876' })
    expect(view.activeProvider).toBe('gemini')
    const stored = await app.database.client.execute('SELECT encrypted_key FROM ai_provider_settings')
    expect(String(stored.rows[0].encrypted_key)).not.toContain('my-secret-api-key')
    expect((await app.services.settings.getProviderConfig('gemini'))?.apiKey).toBe('my-secret-api-key-9876')
  })

  it('tests the connection, lists models and removes the key', async () => {
    expect((await app.services.settings.testConnection('gemini')).ok).toBe(false)
    await app.configureAI()
    const result = await app.services.settings.testConnection('gemini')
    expect(result).toMatchObject({ ok: true, models: [{ id: 'mock-vision-1' }] })
    expect((await app.services.settings.getAISettings()).providers[0].lastTestOk).toBe(true)
    const removed = await app.services.settings.removeKey('gemini')
    expect(removed.providers[0].hasKey).toBe(false)
    expect(removed.activeProvider).toBeNull()
    await expect(app.services.settings.requireActive()).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
  })

  it('keeps the key in memory only when OS encryption is unavailable', async () => {
    const insecure = await createTestApp({ cipherAvailable: false })
    try {
      const view = await insecure.services.settings.saveKey('gemini', 'volatile-key-0001')
      expect(view.secureStorageAvailable).toBe(false)
      expect(view.providers[0].hasKey).toBe(true)
      const stored = await insecure.database.client.execute('SELECT encrypted_key FROM ai_provider_settings')
      expect(stored.rows[0].encrypted_key).toBeNull()
    } finally {
      await insecure.dispose()
    }
  })
})

describe('Intelligent Notes workflow', () => {
  it('imports pages, flags invalid files and duplicates, and keeps originals', async () => {
    const { notes } = app.services
    const document = await notes.create({ title: 'Biology', description: '', language: 'fr' })
    const first = await file('page1.jpg')
    expect((await notes.importPage(document.id, first)).page?.position).toBe(0)
    expect((await notes.importPage(document.id, await file('page2.jpg'))).page?.position).toBe(1)

    const rejected = await notes.importPage(document.id, { name: 'notes.txt', data: new TextEncoder().encode('just some text here') })
    expect(rejected.page).toBeNull()
    expect(rejected.rejectedReason).toContain('not supported')

    const duplicate = await notes.importPage(document.id, { name: 'copy.jpg', data: first.data })
    expect(duplicate.page).toMatchObject({ duplicateKind: 'exact', position: 2 })

    const pages = await notes.pages(document.id)
    expect(pages).toHaveLength(3)
    const stored = await notes.pageFile(pages[0].id, false)
    expect(new Uint8Array(readFileSync(stored.path))).toEqual(first.data)
    expect(existsSync((await notes.pageFile(pages[0].id, true)).path)).toBe(true)
  })

  it('persists page order, rotation, insertion, replacement and deletion', async () => {
    const { notes } = app.services
    const document = await notes.create({ title: 'Order', description: '', language: 'auto' })
    const ids: string[] = []
    for (const name of ['a', 'b', 'c']) ids.push((await notes.importPage(document.id, await file(`${name}.jpg`))).page!.id)

    await notes.reorderPages(document.id, [ids[2], ids[0], ids[1]])
    expect((await notes.pages(document.id)).map((page) => page.id)).toEqual([ids[2], ids[0], ids[1]])
    await expect(notes.reorderPages(document.id, [ids[0], ids[1]])).rejects.toMatchObject({ code: 'VALIDATION' })

    const inserted = (await notes.importPage(document.id, await file('start.jpg'), 0)).page!
    const middle = (await notes.importPage(document.id, await file('middle.jpg'), 2)).page!
    expect((await notes.pages(document.id)).map((page) => page.id)).toEqual([inserted.id, ids[2], middle.id, ids[0], ids[1]])

    expect((await notes.rotatePage(ids[0], 90)).rotation).toBe(90)

    const before = await notes.pageFile(ids[1], false)
    const replaced = await notes.replacePage(ids[1], await file('replacement.jpg'))
    expect(replaced.page).toMatchObject({ id: ids[1], originalFileName: 'replacement.jpg', status: 'imported' })
    expect(existsSync(before.path)).toBe(false)
    expect(existsSync(join(app.root, 'documents', 'notes', document.id, 'replaced'))).toBe(true)

    await notes.deletePage(ids[2])
    expect((await notes.pages(document.id)).map((page) => page.position)).toEqual([0, 1, 2, 3])
  })

  it('refuses to process without an AI provider', async () => {
    const { notes, pipeline } = app.services
    const document = await notes.create({ title: 'No AI', description: '', language: 'auto' })
    await notes.importPage(document.id, await file('a.jpg'))
    await expect(pipeline.process(document.id)).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
    await expect(pipeline.analyze(document.id)).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
  })

  it('transcribes pages with context, allows correction, and generates versioned PDF and Word files', async () => {
    // One job at a time so page 1 is analysed before page 2 is transcribed with it as context.
    await app.dispose()
    app = await createTestApp({ concurrency: 1 })
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Operating Systems', description: '', language: 'en' })
    await notes.update({ id: document.id, options: { mode: 'structure', documentKind: 'lecture', customInstructions: 'Do not summarize the content.', marginNotes: true, redrawDiagrams: false } })
    for (const name of ['p1', 'p2']) await notes.importPage(document.id, await file(`${name}.jpg`))
    app.provider.jsonResponder = () => ({ topic: 'Scheduling', lastWords: 'the scheduler then', endsMidSentence: true, firstWords: 'picks the next', summary: 'About scheduling.' })
    app.provider.textResponder = (request) => `## Page\n\nContent for ${request.prompt.match(/page \d+ of \d+/)?.[0]} with $x^2$`

    expect(await pipeline.process(document.id)).toEqual({ queued: 2 })
    await queue.whenIdle()

    const pages = await notes.pages(document.id)
    expect(pages.map((page) => page.status)).toEqual(['processed', 'processed'])
    expect(pages[1].content).toContain('page 2 of 2')
    // Each page was analysed once (cached afterwards) before being transcribed with its neighbours as context.
    const extraction = app.provider.requests.filter((request) => request.prompt.includes('Operations:'))
    expect(extraction).toHaveLength(2)
    expect(extraction[0].prompt).toContain('Do not summarize the content.')
    expect(extraction[0].prompt).toContain('lecture')
    expect(extraction[0].images[0].mime).toBe('image/jpeg')
    expect(extraction.some((request) => request.prompt.includes('Previous page ends with: "the scheduler then" — continue it directly'))).toBe(true)
    expect(pages.every((page) => page.analysis?.topic === 'Scheduling')).toBe(true)
    expect(JSON.stringify(app.provider.requests)).not.toContain('test-key')
    const jobs = await queue.list()
    expect(jobs.every((job) => job.status === 'completed' && job.model === 'mock-vision-1' && job.kind === 'extract-page' && job.stage === 'completed')).toBe(true)

    const edited = await notes.updatePageContent(pages[0].id, '## Page\n\nCorrected by hand.')
    expect(edited.content).toContain('Corrected by hand')
    expect(edited.extractedContent).toContain('page 1 of 2')

    const v1 = await notes.generateDocument(document.id, 'pdf')
    expect(v1).toMatchObject({ versionNumber: 1, format: 'pdf', pageCount: 2 })
    const rendered = Buffer.from(await notes.readVersionFile(v1.id)).toString()
    expect(rendered.startsWith('%PDF-')).toBe(true)
    expect(rendered).toContain('Corrected by hand')
    expect(rendered).toContain('class="katex"')

    const word = await notes.generateDocument(document.id, 'docx')
    expect(word).toMatchObject({ versionNumber: 2, format: 'docx' })
    expect(Buffer.from(await notes.readVersionFile(word.id)).subarray(0, 2).toString()).toBe('PK')
    expect((await notes.versionFile(word.id)).absolutePath.endsWith('v2.docx')).toBe(true)

    // Continuation: add a page in the middle; existing content must be preserved and only the new page is sent.
    const requestsBefore = app.provider.requests.length
    const added = (await notes.importPage(document.id, await file('p3.jpg'), 1)).page!
    expect(await pipeline.process(document.id)).toEqual({ queued: 1 })
    await queue.whenIdle()
    const after = await notes.pages(document.id)
    expect(after.map((page) => page.id)).toEqual([pages[0].id, added.id, pages[1].id])
    expect(after[0].content).toContain('Corrected by hand')
    expect(after[1].status).toBe('processed')
    expect(app.provider.requests.length - requestsBefore).toBe(2) // one analysis + one extraction for the new page only

    const v3 = await notes.generateDocument(document.id, 'pdf')
    expect(v3).toMatchObject({ versionNumber: 3, pageCount: 3 })
    const versions = await notes.versions(document.id)
    expect(versions.map((version) => version.versionNumber)).toEqual([3, 2, 1])
    expect(existsSync((await notes.versionFile(v1.id)).absolutePath)).toBe(true)
    expect((await notes.get(document.id)).versionCount).toBe(3)

    expect((await notes.resetPageContent(pages[0].id)).content).toContain('page 1 of 2')
    const checks = await notes.contentChecks(document.id)
    expect(checks).toEqual([])
  })

  it('records failures without losing files, and recovers on retry', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Failing', description: '', language: 'auto' })
    const page = (await notes.importPage(document.id, await file('a.jpg'))).page!
    app.provider.textResponder = () => {
      throw new AppError('QUOTA')
    }
    await pipeline.process(document.id)
    await queue.whenIdle()
    const failed = (await notes.pages(document.id))[0]
    expect(failed.status).toBe('failed')
    expect(failed.error).toContain('quota')
    expect(existsSync((await notes.pageFile(page.id, false)).path)).toBe(true)
    const [job] = await queue.list()
    expect(job).toMatchObject({ status: 'failed', errorCode: 'QUOTA' })

    app.provider.textResponder = () => 'Recovered text'
    await queue.retry(job.id)
    await queue.whenIdle()
    expect((await notes.pages(document.id))[0]).toMatchObject({ status: 'processed', content: 'Recovered text' })
    expect((await queue.list()).map((item) => item.status).sort()).toEqual(['completed', 'failed'])
  })

  it('retries transient provider errors and rejects unusable output', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Transient', description: '', language: 'auto' })
    await notes.importPage(document.id, await file('a.jpg'))
    let attempts = 0
    app.provider.textResponder = () => {
      if (++attempts < 2) throw new AppError('RATE_LIMIT')
      return 'Finally'
    }
    await pipeline.process(document.id)
    await queue.whenIdle()
    expect((await notes.pages(document.id))[0].content).toBe('Finally')

    app.provider.textResponder = () => '   '
    await pipeline.process(document.id, undefined, true)
    await queue.whenIdle()
    const page = (await notes.pages(document.id))[0]
    expect(page.status).toBe('failed')
    expect((await queue.list())[0].errorCode).toBe('INVALID_AI_OUTPUT')
  })

  it('cancels a running task and restores the page state', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Cancel', description: '', language: 'auto' })
    await notes.importPage(document.id, await file('a.jpg'))
    app.provider.textResponder = (request) =>
      new Promise<string>((_, reject) => request.signal?.addEventListener('abort', () => reject(new AppError('CANCELLED'))))
    await pipeline.process(document.id)
    await new Promise((resolve) => setTimeout(resolve, 150))
    const [job] = await queue.list()
    expect(job.status).toBe('processing')
    await queue.cancel(job.id)
    await queue.whenIdle()
    expect((await queue.get(job.id)).status).toBe('cancelled')
    expect((await notes.pages(document.id))[0].status).toBe('imported')
  })

  it('deletes a document with its pages and files', async () => {
    const { notes } = app.services
    const document = await notes.create({ title: 'Temp', description: '', language: 'auto' })
    await notes.importPage(document.id, await file('a.jpg'))
    await notes.delete(document.id)
    expect(await notes.list()).toEqual([])
    const orphans = await app.database.client.execute('SELECT count(*) AS n FROM document_pages')
    expect(Number(orphans.rows[0].n)).toBe(0)
    expect(existsSync(join(app.root, 'documents', 'notes', document.id))).toBe(false)
  })
})

describe('Intelligent Data Extraction workflow', () => {
  const fields: SchemaField[] = [
    { id: 'f1', key: 'name', label: 'Full name', type: 'text', required: true, description: '', options: [] },
    { id: 'f2', key: 'age', label: 'Age', type: 'number', required: false, description: '', options: [] },
    { id: 'f3', key: 'gender', label: 'Gender', type: 'single_choice', required: true, description: '', options: ['Male', 'Female'] },
    { id: 'f4', key: 'birth', label: 'Date of birth', type: 'date', required: false, description: '', options: [] }
  ]

  it('validates the schema when saving it', async () => {
    const { extraction } = app.services
    const project = await extraction.create({ name: 'Survey', description: '' })
    await expect(
      extraction.update({ id: project.id, fields: [fields[0], { ...fields[1], key: 'name' }] })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const saved = await extraction.update({ id: project.id, fields })
    expect(saved.fields.map((item) => item.key)).toEqual(['name', 'age', 'gender', 'birth'])
  })

  it('extracts, validates, lets the user correct, and exports', async () => {
    const { extraction, queue, exports } = app.services
    await app.configureAI()
    const project = await extraction.create({ name: 'Field Survey', description: '' })
    await expect(extraction.process(project.id)).rejects.toMatchObject({ code: 'VALIDATION' })
    await extraction.update({ id: project.id, fields })

    const form1 = await extraction.importForm({ projectId: project.id, name: 'form1.jpg', pages: [await file('form1.jpg')] })
    const form2 = await extraction.importForm({
      projectId: project.id,
      name: 'form2 (2 pages)',
      pages: [await file('form2a.jpg'), await file('form2b.jpg')]
    })
    expect(form2.form?.pages).toHaveLength(2)
    const bad = await extraction.importForm({ projectId: project.id, name: 'x.exe', pages: [{ name: 'x.exe', data: new TextEncoder().encode('MZ not an image at all') }] })
    expect(bad.form).toBeNull()
    const again = await extraction.importForm({ projectId: project.id, name: 'form1-copy.jpg', pages: [await file('form1-copy.jpg', 'form1.jpg')] })
    expect(again.form?.duplicateOfFormId).toBe(form1.form?.id)
    await extraction.deleteForm(again.form!.id)

    app.provider.jsonResponder = (request) =>
      request.images.length === 1
        ? { values: { name: 'Zali Steeve', age: '24', gender: 'male', birth: '31/02/2001', invented: 'x' }, uncertain: ['name'] }
        : { values: { name: null, age: 'unknown', gender: 'Other', birth: '2000-05-17' } }

    expect(await extraction.process(project.id)).toEqual({ queued: 2 })
    await queue.whenIdle()

    const records = await extraction.records(project.id)
    expect(records).toHaveLength(2)
    const first = records.find((record) => record.formDocumentId === form1.form?.id)!
    const second = records.find((record) => record.formDocumentId === form2.form?.id)!
    expect(first.values).toEqual({ name: 'Zali Steeve', age: 24, gender: 'Male', birth: '2001-02-31' })
    expect(first.values).not.toHaveProperty('invented')
    expect(first.evaluation.name.status).toBe('needs_review')
    expect(first.evaluation.birth.status).toBe('invalid')
    expect(second.evaluation.name.status).toBe('missing')
    expect(second.evaluation.age.status).toBe('invalid')
    expect(second.evaluation.gender.status).toBe('invalid')
    expect(app.provider.requests.find((request) => request.images.length === 2)?.prompt).toContain('"gender"')

    const corrected = await extraction.updateRecord({ recordId: first.id, values: { birth: '2001-02-28' }, markReviewed: ['name'] })
    expect(corrected.evaluation.birth.status).toBe('valid')
    expect(corrected.evaluation.name.status).toBe('valid')
    await extraction.updateRecord({ recordId: second.id, values: { name: 'Ama', age: 31, gender: 'Female' } })

    const manual = await extraction.addRecord(project.id)
    expect(manual.source).toBe('manual')
    expect(manual.evaluation.name.status).toBe('missing')
    await extraction.deleteRecord(manual.id)

    const csv = await extraction.export(project.id, 'csv')
    const text = readFileSync(csv.path, 'utf8')
    expect(text).toContain('Full name,Age,Gender,Date of birth')
    expect(text).toContain('Zali Steeve,24,Male,2001-02-28')
    expect(text).toContain('Ama,31,Female,2000-05-17')

    const xlsx = await extraction.export(project.id, 'xlsx')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(xlsx.path)
    expect(workbook.worksheets[0].rowCount).toBe(3)

    const listed = await exports.list()
    expect(listed.map((entry) => entry.type).sort()).toEqual(['csv', 'xlsx'])
    expect(listed.every((entry) => entry.exists && entry.size > 0)).toBe(true)
    await exports.delete(csv.id)
    expect(existsSync(csv.path)).toBe(false)
    expect(await exports.list()).toHaveLength(1)

    const dashboard = await app.services.dashboard()
    expect(dashboard.stats).toMatchObject({ extractionProjects: 1, formsProcessed: 2, records: 2, documents: 0 })
    expect(dashboard.aiConfigured).toBe(true)
  })

  it('fails a form when the AI answer is not usable, keeping the form', async () => {
    const { extraction, queue } = app.services
    await app.configureAI()
    const project = await extraction.create({ name: 'Broken', description: '' })
    await extraction.update({ id: project.id, fields })
    await extraction.importForm({ projectId: project.id, name: 'f.jpg', pages: [await file('f.jpg')] })
    app.provider.jsonResponder = () => 'not an object'
    await extraction.process(project.id)
    await queue.whenIdle()
    const [form] = await extraction.forms(project.id)
    expect(form.status).toBe('failed')
    expect(await extraction.records(project.id)).toEqual([])
  })
})

describe('document intelligence pipeline', () => {
  const analysisFor = (topic: string, extra: Record<string, unknown> = {}) => ({ topic, firstWords: `${topic} starts`, lastWords: `${topic} ends`, summary: `About ${topic}.`, contentKinds: ['text'], ...extra })

  it('analyses pages once, proposes an order with gaps, applies it around locked pages, and flags staleness', async () => {
    await app.dispose()
    app = await createTestApp({ concurrency: 1 })
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Analysis', description: '', language: 'en' })
    const ids: string[] = []
    for (const name of ['intro', 'proof', 'definition']) ids.push((await notes.importPage(document.id, await file(`${name}.jpg`))).page!.id)

    // Pages are analysed in order (concurrency 1), then the document analysis receives their descriptions.
    let analysed = 0
    const topics = ['Introduction', 'Proof of the theorem', 'Definition of a group']
    app.provider.jsonResponder = (request) => {
      if (request.images.length === 1) return analysisFor(topics[analysed++], analysed === 2 ? { referencesEarlier: ['the definition of a group'] } : {})
      expect(request.prompt).toContain('P1 (imported #1')
      expect(request.prompt).toContain('Proof of the theorem')
      return {
        subject: 'Group theory',
        outline: ['Definitions', 'Theorem'],
        order: [{ page: 'P1', confidence: 'high', reason: 'introduction' }, { page: 'P3', confidence: 'medium', reason: 'definition before use' }, { page: 'P2', confidence: 'low', reason: 'proof uses the definition' }],
        gaps: [{ after: 'P3', before: 'P2', severity: 'possible', description: 'The theorem statement seems to be missing.', evidence: 'The proof refers to a theorem no page states.', suspectedTopic: 'Statement of the theorem' }],
        overallConfidence: 'medium',
        notes: 'Reasonable confidence.'
      }
    }

    expect(await pipeline.analyze(document.id)).toEqual({ queued: 4 })
    await queue.whenIdle()
    const jobs = await queue.list()
    expect(jobs.filter((job) => job.kind === 'analyze-page' && job.status === 'completed')).toHaveLength(3)
    expect(jobs.find((job) => job.kind === 'analyze-document')?.status).toBe('completed')
    expect(app.provider.requests).toHaveLength(4)

    const analysis = await pipeline.latestAnalysis(document.id)
    expect(analysis).toMatchObject({ subject: 'Group theory', overallConfidence: 'medium', stale: false })
    expect(analysis?.proposal.map((entry) => entry.pageId)).toEqual([ids[0], ids[2], ids[1]])
    const status = await pipeline.pipelineStatus(document.id)
    expect(status).toMatchObject({ pageCount: 3, analyzedPages: 3, hasDocumentAnalysis: true, openGaps: 1, activeJobs: [] })

    // The order is never changed without the user's action.
    expect((await notes.pages(document.id)).map((page) => page.id)).toEqual(ids)
    await notes.setPageLock(ids[1], true)
    await pipeline.applyProposedOrder(document.id)
    expect((await notes.pages(document.id)).map((page) => page.id)).toEqual([ids[0], ids[1], ids[2]])
    await notes.setPageLock(ids[1], false)
    await pipeline.applyProposedOrder(document.id)
    expect((await notes.pages(document.id)).map((page) => page.id)).toEqual([ids[0], ids[2], ids[1]])

    // Re-analysing without changes sends nothing for the pages (cached) — only the document step runs.
    const before = app.provider.requests.length
    await pipeline.analyze(document.id)
    await queue.whenIdle()
    expect(app.provider.requests.length - before).toBe(1)

    // Gaps: review, suggest, insert as a labelled block, never silently.
    // The second analysis ran on the applied order, so its P2/P3 labels map to the current positions.
    const [gap] = await pipeline.gaps(document.id)
    expect(gap).toMatchObject({ afterPageId: ids[1], beforePageId: ids[2], severity: 'possible', status: 'open', suggestion: null })
    app.provider.jsonResponder = () => ({ content: 'Theorem (Lagrange). The order of a subgroup divides the order of the group.', rationale: 'The proof uses this statement.', confidence: 'medium' })
    await pipeline.suggestGap(gap.id)
    await queue.whenIdle()
    const suggested = (await pipeline.gaps(document.id))[0]
    expect(suggested.suggestion).toMatchObject({ confidence: 'medium', model: 'mock-vision-1' })
    expect(suggested.suggestion?.content).toContain('Lagrange')
    expect((await notes.pages(document.id)).every((page) => page.content === null)).toBe(true) // nothing merged automatically
    await notes.updatePageContent(ids[1], '# Definition')
    const page = await pipeline.insertGapSuggestion(gap.id)
    expect(page.content).toContain('# Definition\n\n:::ai-suggestion Possible missing content — Statement of the theorem')
    expect(page.content).toContain('Lagrange')
    expect((await pipeline.gaps(document.id))[0].status).toBe('resolved')
    expect((await notes.contentChecks(document.id)).map((check) => check.kind)).toEqual(['ai_suggestion'])
    expect((await pipeline.updateGap(gap.id, 'ignored')).status).toBe('ignored')

    // Rotating a page invalidates its analysis and marks the document analysis stale.
    await notes.rotatePage(ids[0], 90)
    expect((await pipeline.latestAnalysis(document.id))?.stale).toBe(true)
    expect((await pipeline.pipelineStatus(document.id)).analyzedPages).toBe(2)
  })

  it('reports failed page analyses instead of guessing an order', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Broken', description: '', language: 'en' })
    await notes.importPage(document.id, await file('x.jpg'))
    app.provider.jsonResponder = () => {
      throw new AppError('INVALID_API_KEY')
    }
    await pipeline.analyze(document.id)
    await queue.whenIdle()
    const jobs = await queue.list()
    expect(jobs.find((job) => job.kind === 'analyze-page')).toMatchObject({ status: 'failed', errorCode: 'INVALID_API_KEY' })
    expect(jobs.find((job) => job.kind === 'analyze-document')?.status).toBe('failed')
    expect(await pipeline.latestAnalysis(document.id)).toBeNull()
    expect(new Set(app.provider.modelsUsed)).toEqual(new Set(['mock-vision-1']))
  })
})

describe('free-model policy in the service layer', () => {
  it('auto-selects the best verified free model and never a paid one', async () => {
    const { settings } = app.services
    await settings.saveKey('gemini', 'test-key-1234567890')
    const view = await settings.getAISettings()
    expect(view).toMatchObject({ freeMode: true, autoSelectModel: true })
    expect((await settings.requireActive('notes')).config.model).toBe('gemini-4-hydrogen')
    await settings.setAutoSelect(false)
    await expect(settings.requireActive('notes')).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
    await expect(settings.setModel('gemini', 'gemini-4-carbon')).rejects.toThrowError(/Free Mode is on/)
    await settings.setModel('gemini', 'gemini-3.5-flash-lite')
    expect((await settings.requireActive('notes')).config.model).toBe('gemini-3.5-flash-lite')
    const models = await settings.listModels('gemini')
    expect(models.every((model) => model.registry && !model.unverified)).toBe(true)
    expect(models[0].registry?.tier).toBe('basic')
  })

  it('refuses to send requests to unverified models while Free Mode is on, and allows them explicitly when off', async () => {
    const { settings, notes, pipeline, queue } = app.services
    await settings.saveKey('gemini', 'test-key-1234567890')
    await settings.setAutoSelect(false)
    await settings.setFreeMode(false)
    await settings.setModel('gemini', 'mock-vision-1')
    await settings.setFreeMode(true)
    const document = await notes.create({ title: 'Policy', description: '', language: 'en' })
    await notes.importPage(document.id, await file('a.jpg'))
    await expect(pipeline.process(document.id)).rejects.toThrowError(/not on the verified free-model list/)
    expect(app.provider.requests).toHaveLength(0)
    await settings.setFreeMode(false)
    const listed = await settings.listModels('gemini')
    expect(listed.find((model) => model.id === 'mock-vision-1')?.unverified).toBe(true)
    await pipeline.process(document.id)
    await queue.whenIdle()
    expect(app.provider.requests.length).toBeGreaterThan(0)
    expect(new Set(app.provider.modelsUsed)).toEqual(new Set(['mock-vision-1']))
  })

  it('keeps the same model when a free model is exhausted and quota fallback is off', async () => {
    const { settings, notes, pipeline, queue } = app.services
    await settings.saveKey('gemini', 'test-key-1234567890')
    await settings.setQuotaFallback(false)
    const document = await notes.create({ title: 'Quota', description: '', language: 'en' })
    await notes.importPage(document.id, await file('a.jpg'))
    app.provider.jsonResponder = () => {
      throw new AppError('QUOTA')
    }
    await pipeline.process(document.id)
    await queue.whenIdle()
    const [job] = await queue.list()
    expect(job).toMatchObject({ status: 'failed', errorCode: 'QUOTA', model: 'gemini-4-hydrogen' })
    expect(job.errorMessage).toContain('quota')
    expect(new Set(app.provider.modelsUsed)).toEqual(new Set(['gemini-4-hydrogen']))
  })

  it('continues with the next verified free model when the daily quota of one is used up', async () => {
    const { settings, notes, pipeline, queue } = app.services
    await settings.saveKey('gemini', 'test-key-1234567890')
    const document = await notes.create({ title: 'Fallback', description: '', language: 'en' })
    for (const name of ['q1', 'q2', 'q3']) await notes.importPage(document.id, await file(`${name}.jpg`))
    const daily = { retryAfterMs: 13 * 3_600_000 }
    app.provider.textResponder = (request) => {
      // The best free model's daily quota is used up; the next one works.
      if (app.provider.modelsUsed[app.provider.modelsUsed.length - 1] === 'gemini-4-hydrogen') throw new AppError('QUOTA', undefined, 'per day', daily)
      return `Done ${request.prompt.match(/page \d+/)?.[0]}`
    }
    await pipeline.convert(document.id)
    await queue.whenIdle()
    expect((await notes.pages(document.id)).every((page) => page.status === 'processed')).toBe(true)
    expect((await pipeline.pipelineStatus(document.id)).conversion?.state).toBe('done')
    // Only the first request reached the exhausted model; every task finished on a verified free model.
    expect(app.provider.modelsUsed.filter((model) => model === 'gemini-4-hydrogen')).toHaveLength(1)
    const jobs = (await queue.list()).filter((job) => job.kind === 'extract-page')
    expect(jobs.every((job) => job.status === 'completed' && job.model === 'gemini-3.8-flash')).toBe(true)
    const view = await settings.getAISettings()
    expect(view.exhaustedModels.map((entry) => entry.model)).toEqual(['gemini-4-hydrogen'])

    // When every free model is used up, the message says when to come back.
    app.provider.textResponder = () => {
      throw new AppError('QUOTA', undefined, 'per day', daily)
    }
    await notes.importPage(document.id, await file('q4.jpg'))
    await pipeline.process(document.id)
    await queue.whenIdle()
    const failed = (await queue.list())[0]
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'QUOTA' })
    expect(failed.errorMessage).toContain('Every free model has used its daily quota')
  })
})

describe('processing queue recovery', () => {
  it('marks tasks interrupted by a shutdown as failed and retryable', async () => {
    const { notes, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Interrupted', description: '', language: 'auto' })
    const page = (await notes.importPage(document.id, await file('a.jpg'))).page!
    await app.database.client.execute({
      sql: "INSERT INTO processing_jobs (id, module, target_id, parent_id, label, status, progress, created_at) VALUES ('stale', 'notes', ?, ?, 'x', 'processing', 0.1, 1)",
      args: [page.id, document.id]
    })
    await queue.recoverInterrupted()
    expect(await queue.get('stale')).toMatchObject({ status: 'failed', errorCode: 'CANCELLED' })
    expect((await notes.pages(document.id))[0].status).toBe('failed')
    await queue.retry('stale')
    await queue.whenIdle()
    expect((await notes.pages(document.id))[0].status).toBe('processed')
  })
})

describe('provider rate limits', () => {
  it('waits out per-minute refusals instead of failing pages, and retries what failed per project', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Free tier', description: '', language: 'auto' })
    for (const name of ['r1', 'r2', 'r3', 'r4']) await notes.importPage(document.id, await file(`${name}.jpg`))
    let refusals = 0
    app.provider.textResponder = () => {
      // The first requests are refused the way Gemini's free tier refuses them.
      if (refusals++ < 3) throw new AppError('RATE_LIMIT', undefined, 'HTTP 429', { retryAfterMs: 100, requestsPerMinute: 100 })
      return 'Transcribed'
    }
    await pipeline.convert(document.id)
    await queue.whenIdle()
    expect((await notes.pages(document.id)).map((page) => page.status)).toEqual(['processed', 'processed', 'processed', 'processed'])
    expect((await pipeline.pipelineStatus(document.id)).conversion?.state).toBe('done')
    expect((await queue.list()).every((job) => job.status === 'completed')).toBe(true)

    // A daily quota cannot be waited out: the page fails, and one click retries it once the quota is back.
    const other = await notes.create({ title: 'Daily quota', description: '', language: 'auto' })
    await notes.importPage(other.id, await file('d1.jpg'))
    app.provider.textResponder = () => {
      throw new AppError('QUOTA')
    }
    await pipeline.process(other.id)
    await queue.whenIdle()
    expect((await notes.pages(other.id))[0].status).toBe('failed')
    app.provider.textResponder = () => 'Back'
    expect(await queue.retryFailed(other.id)).toBe(1)
    await queue.whenIdle()
    expect((await notes.pages(other.id))[0].status).toBe('processed')
    expect(await queue.retryFailed(other.id)).toBe(0)
  })
})
describe('prompt previews', () => {
  it('previews exactly the prompt that is sent, with the system instructions removed', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Preview', description: '', language: 'en' })
    const page = (await notes.importPage(document.id, await file('v1.jpg'))).page!
    // A draft option is previewed without being saved.
    const before = await pipeline.previewPrompt(document.id, 'extraction', page.id)
    const draft = await pipeline.previewPrompt(document.id, 'extraction', page.id, { ...document.options, redrawDiagrams: false })
    expect(draft.system).not.toBe(before.system)
    expect((await notes.get(document.id)).options.redrawDiagrams).toBe(true)

    app.provider.jsonResponder = () => ({ topic: 'Intro', firstWords: 'a', lastWords: 'b', summary: 'c' })
    await pipeline.process(document.id)
    await queue.whenIdle()
    // Built with the same code and the same context (the page analysis) as the request that was sent.
    const preview = await pipeline.previewPrompt(document.id, 'extraction', page.id)
    const sent = app.provider.requests.find((request) => request.prompt.includes('Operations:'))!
    expect(sent.prompt).toBe(preview.full)
    expect(sent.system).toBe(preview.system)
    expect(sent.system).toContain('Diagrams and figures')
  })
})

describe('whole-document transformation', () => {
  const academic = { mode: 'academic' as const, documentKind: 'math_science' as const, customInstructions: '', marginNotes: false, redrawDiagrams: false }
  const pageOf = (prompt: string) => Number(/page (\d+) of \d+/.exec(prompt)?.[1])

  /** Progress values the job reported, in order. */
  const progressOf = (jobId: string) => app.events.flatMap((event) => (event.type === 'job' && event.job.id === jobId ? [event.job.progress] : []))

  it('transforms a multi-page course as ONE job with shared context, verified exercises and one validated PDF', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Calculus I', description: '', language: 'en' })
    await notes.update({ id: document.id, options: academic })
    for (const name of ['c1', 'c2', 'c3']) await notes.importPage(document.id, await file(`${name}.jpg`))
    const pages: Record<number, string> = {
      1: '## Chapter 1 — Limits\n\n:::definition Limit\nThe value a function approaches.\n:::\n\nWe now show that the limit of the function',
      2: 'is equal to $2$ when $x$ tends to $1$.\n\n:::exercise Exercise 1\nSolve $x + 1 = 3$.\n:::\n\n:::solution As written\n$x = 4$\n:::\n\n:::correction\n$x = 2$\n:::',
      3: '## Chapter 2 — Derivatives\n\n### Rules\n\nThe derivative of $x^2$ is $2x$.'
    }
    app.provider.textResponder = (request) => pages[pageOf(request.prompt)]
    app.provider.jsonResponder = () => ({ items: [{ id: 'E1', verdict: 'corrected', solution: '$x = 3 - 1 = 2$', explanation: 'The handwritten solution added 1 instead of subtracting it.' }] })

    expect(await pipeline.convert(document.id)).toEqual({ queued: 1 })
    // A second request while it runs does not start a duplicate job.
    expect(await pipeline.convert(document.id)).toEqual({ queued: 0 })
    await queue.whenIdle()

    const jobs = await queue.list()
    expect(jobs.map((job) => [job.kind, job.status])).toEqual([['transform-document', 'completed']])

    // One request per page, in reading order, each carrying the document context; then one verification request.
    const reads = app.provider.requests.filter((request) => request.images.length === 1)
    expect(reads.map((request) => pageOf(request.prompt))).toEqual([1, 2, 3])
    expect(reads[0].system).toContain('You are Scantra AI, an advanced multimodal academic document reconstruction and transformation engine.')
    expect(reads[1].prompt).toContain('We now show that the limit of the function')
    expect(reads[1].prompt).toContain('stopped mid-sentence')
    expect(reads[1].prompt).toContain('Already defined (do not redefine, refer to them): Limit')
    expect(reads[2].prompt).toContain('Sections so far: Chapter 1 — Limits')
    const verification = app.provider.requests.filter((request) => request.images.length === 0)
    expect(verification).toHaveLength(1)
    expect(verification[0].prompt).toContain('Solution as written:\n$x = 4$')

    // Progress: monotonic, from the backend, and 100% only at completion.
    const progress = progressOf(jobs[0].id)
    expect(progress.every((value, index) => index === 0 || value >= progress[index - 1])).toBe(true)
    expect(progress.filter((value) => value === 1)).toHaveLength(1)
    expect(progress[progress.length - 1]).toBe(1)

    const status = await pipeline.pipelineStatus(document.id)
    const versions = await notes.versions(document.id)
    expect(versions).toHaveLength(1)
    expect(status.conversion).toMatchObject({ state: 'done', progress: 1, versionId: versions[0].id, error: null })
    expect(versions[0].settings).toMatchObject({ coverPage: true, tableOfContents: true })

    const pdf = Buffer.from(await notes.readVersionFile(versions[0].id)).toString()
    expect(pdf).toContain('We now show that the limit of the function is equal to') // joined across the page break
    expect(pdf).toContain('class="toc"')
    expect(pdf).toContain('class="callout callout-solution"')
    expect(pdf).toContain('Corrected solution — Verified')
    expect(pdf).toContain('What was wrong:')
    expect(pdf.indexOf('Chapter 1')).toBeLessThan(pdf.indexOf('Chapter 2'))
    // The original handwritten solution is kept, distinct from the verified one.
    const page2 = (await notes.pages(document.id))[1].content ?? ''
    expect(page2).toContain(':::solution As written\n$x = 4$\n:::')
  })

  it('never reports a failed transformation as complete, and resumes without repeating finished pages', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Interrupted', description: '', language: 'auto' })
    await notes.update({ id: document.id, options: academic })
    for (const name of ['i1', 'i2', 'i3']) await notes.importPage(document.id, await file(`${name}.jpg`))
    app.provider.textResponder = (request) => {
      if (pageOf(request.prompt) === 2) throw new AppError('QUOTA')
      return `Content of page ${pageOf(request.prompt)}.`
    }
    await pipeline.convert(document.id)
    await queue.whenIdle()

    const failed = await pipeline.pipelineStatus(document.id)
    expect(failed.conversion?.state).toBe('failed')
    expect(failed.conversion?.progress).toBeLessThan(1)
    expect(failed.conversion?.error).toContain('quota')
    expect(await notes.versions(document.id)).toEqual([])
    expect((await notes.pages(document.id)).map((page) => page.status)).toEqual(['processed', 'failed', 'imported'])

    app.provider.textResponder = (request) => `Content of page ${pageOf(request.prompt)}.`
    await pipeline.convert(document.id)
    await queue.whenIdle()
    expect((await pipeline.pipelineStatus(document.id)).conversion?.state).toBe('done')
    // Page 1 was read once in total: the resume reused it.
    expect(app.provider.requests.filter((request) => pageOf(request.prompt) === 1)).toHaveLength(1)
    expect(await notes.versions(document.id)).toHaveLength(1)
  })

  it('keeps an unreadable page as a visible "to review" section instead of failing the document', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Partly unreadable', description: '', language: 'auto' })
    await notes.update({ id: document.id, options: academic })
    for (const name of ['u1', 'u2']) await notes.importPage(document.id, await file(`${name}.jpg`))
    app.provider.textResponder = (request) => (pageOf(request.prompt) === 2 ? '   ' : 'Readable page content.')
    await pipeline.convert(document.id)
    await queue.whenIdle()
    expect((await pipeline.pipelineStatus(document.id)).conversion?.state).toBe('done')
    // The unreadable page was asked twice (one retry), then flagged.
    expect(app.provider.requests.filter((request) => pageOf(request.prompt) === 2)).toHaveLength(2)
    const pdf = Buffer.from(await notes.readVersionFile((await notes.versions(document.id))[0].id)).toString()
    expect(pdf).toContain('Readable page content.')
    expect(pdf).toContain('Scantra AI could not read page 2 of the source')
    expect(await notes.contentChecks(document.id)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'review_marker' })]))
  })

  it('goes straight to the PDF when every page is already reconstructed', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Ready', description: '', language: 'auto' })
    const page = (await notes.importPage(document.id, await file('r1.jpg'))).page!
    await notes.updatePageContent(page.id, 'Typed by hand')
    expect(await pipeline.convert(document.id)).toEqual({ queued: 1 })
    await queue.whenIdle()
    expect(app.provider.requests).toHaveLength(0)
    expect((await pipeline.pipelineStatus(document.id)).conversion).toMatchObject({ state: 'done', progress: 1 })
  })

  it('reports a transformation interrupted by a shutdown as resumable', async () => {
    const { notes, pipeline, queue } = app.services
    await app.configureAI()
    const document = await notes.create({ title: 'Shutdown', description: '', language: 'auto' })
    await notes.importPage(document.id, await file('s1.jpg'))
    await app.database.client.execute({
      sql: "INSERT INTO processing_jobs (id, module, kind, target_id, parent_id, label, status, stage, progress, created_at, started_at) VALUES ('t1', 'notes', 'transform-document', ?, ?, 'x', 'processing', 'reading', 0.4, 1, 1)",
      args: [document.id, document.id]
    })
    await queue.recoverInterrupted()
    expect((await pipeline.pipelineStatus(document.id)).conversion).toMatchObject({ state: 'interrupted', progress: 0.4 })
  })
})
