import { and, desc, eq, inArray } from 'drizzle-orm'
import { documentAnalyses, documentGaps, documentPages, documentVersions } from '@infra/database/schema'
import { prepareForAI } from '@infra/storage/image'
import type {
  ConversionStatus,
  DocumentAnalysis,
  DocumentPage,
  GapAlert,
  GapStatus,
  GapSuggestion,
  JobKind,
  NotesDocument,
  NotesProcessingOptions,
  PageAnalysis,
  PageStatus,
  PipelineStatus,
  ProcessingJob,
  PromptStageId
} from '@shared/types'
import { LANGUAGES, TRANSFORM_STAGES } from '@shared/constants'
import { AppError, toAppError } from '@shared/errors'
import { normalizeNotesOutput } from '@core/notes/content'
import { applyVerification, assembleDocument, documentContextFrom, findExercises, parseVerificationOutput, type ExerciseGroup } from '@core/notes/assemble'
import { buildVerificationPrompt } from '@core/processing/academic-instruction'
import {
  analysisInputHash,
  applyDetectedNumbers,
  pageLabel,
  pageSourceHash,
  parseDocumentAnalysisOutput,
  parsePageAnalysisOutput,
  reconcileOrder,
  type AnalyzedPage
} from '@core/notes/ordering'
import { buildDocumentAnalysisPrompt, buildGapSuggestionPrompt, buildNotesPrompt, buildPageAnalysisPrompt, type BuiltPrompt } from '@core/processing/notes-prompt'
import { newId, now, parseJson, sleep, type AppContext } from './context'
import type { ActiveAI, JobContext, JobQueue, JobRunner, TargetState } from './job-queue'
import type { AIOperation, SettingsService } from './settings-service'
import { toPage, type NotesService, type PageRow } from './notes-service'

type AnalysisRow = typeof documentAnalyses.$inferSelect
type GapRow = typeof documentGaps.$inferSelect

const toGap = (row: GapRow): GapAlert => ({
  id: row.id,
  documentId: row.documentId,
  afterPageId: row.afterPageId,
  beforePageId: row.beforePageId,
  severity: row.severity as GapAlert['severity'],
  description: row.description,
  evidence: row.evidence,
  suspectedTopic: row.suspectedTopic,
  status: row.status as GapStatus,
  suggestion: parseJson<GapSuggestion | null>(row.suggestionJson, null),
  createdAt: row.createdAt
})

/** Exercises verified per request: small enough for a complete, careful answer. */
const VERIFICATION_BATCH = 8

const freshHash = (row: PageRow): string => pageSourceHash(row.sha256, row.rotation)
/** Identity of the analysis inputs from the CURRENT images: a rotated or replaced page changes it even before re-analysis. */
const currentInputHash = (rows: PageRow[]): string =>
  analysisInputHash(rows.map((row) => ({ id: row.id, analysis: hasFreshAnalysis(row) ? parseJson<PageAnalysis | null>(row.analysisJson, null) : null })))
const hasFreshAnalysis = (row: PageRow): boolean => parseJson<PageAnalysis | null>(row.analysisJson, null)?.sourceHash === freshHash(row)

/**
 * The document intelligence pipeline: page analysis → document analysis (order + gaps) → contextual
 * extraction → gap suggestions. Runs as queue jobs so the UI stays responsive, and caches every stage by
 * content hash so unchanged pages are never sent to the provider twice.
 */
export class NotesPipeline implements JobRunner {
  constructor(
    private readonly ctx: AppContext,
    private readonly notes: NotesService,
    private readonly settings: SettingsService,
    private readonly queue: JobQueue
  ) {
    queue.register('notes', this)
  }

  operationFor(kind: JobKind): AIOperation {
    return kind === 'extract-page' || kind === 'generate-document' || kind === 'transform-document' ? 'notes' : 'analysis'
  }

  // ---------- Queueing ----------

  /** Analyses pages whose image changed since their last analysis, then the whole document. */
  async analyze(documentId: string, force = false): Promise<{ queued: number }> {
    const document = await this.notes.get(documentId)
    await this.settings.requireActive('analysis')
    const rows = await this.notes.pageRows(documentId)
    if (rows.length === 0) throw new AppError('VALIDATION', 'Import pages before analysing the document.')
    let queued = 0
    for (const row of rows) {
      if (!force && hasFreshAnalysis(row)) continue
      if (await this.queue.hasActiveJob(row.id, 'analyze-page')) continue
      await this.queue.enqueue({ module: 'notes', kind: 'analyze-page', targetId: row.id, parentId: documentId, label: `${document.title} — analyse page ${row.position + 1}` })
      queued++
    }
    if (!(await this.queue.hasActiveJob(documentId, 'analyze-document'))) {
      await this.queue.enqueue({ module: 'notes', kind: 'analyze-document', targetId: documentId, parentId: documentId, label: `${document.title} — reconstruct order and detect gaps` })
      queued++
    }
    return { queued }
  }

  /** Queues pages for extraction. By default only pages that have not been processed yet. */
  async process(documentId: string, pageIds?: string[], reprocess = false): Promise<{ queued: number }> {
    const document = await this.notes.get(documentId)
    await this.settings.requireActive('notes')
    const wanted = pageIds ? new Set(pageIds) : null
    let queued = 0
    for (const row of await this.notes.pageRows(documentId)) {
      if (wanted && !wanted.has(row.id)) continue
      if (!reprocess && row.status === 'processed') continue
      if (await this.queue.hasActiveJob(row.id, 'extract-page')) continue
      await this.queue.enqueue({ module: 'notes', kind: 'extract-page', targetId: row.id, parentId: documentId, label: `${document.title} — page ${row.position + 1}` })
      queued++
    }
    return { queued }
  }

  /**
   * Whole-document transformation of a scanned document: ONE job that reads and reconstructs every page in order with
   * the shared document context, verifies the exercises, assembles the document and produces one validated PDF.
   * Calling it again while it runs does nothing (no duplicate job); after a failure it resumes, reusing every page
   * already reconstructed so no request is repeated.
   */
  async convert(documentId: string): Promise<{ queued: number }> {
    const document = await this.notes.get(documentId)
    await this.settings.requireActive('notes')
    const rows = await this.notes.pageRows(documentId)
    if (rows.length === 0) throw new AppError('VALIDATION', 'Import the pages of the document before converting it.')
    if (await this.queue.hasActiveJob(documentId, 'transform-document')) return { queued: 0 }
    await this.queue.enqueue({ module: 'notes', kind: 'transform-document', targetId: documentId, parentId: documentId, label: `${document.title} — transform document` })
    return { queued: 1 }
  }

  async suggestGap(gapId: string): Promise<void> {
    const gap = await this.gapRow(gapId)
    const document = await this.notes.get(gap.documentId)
    await this.settings.requireActive('analysis')
    if (await this.queue.hasActiveJob(gapId, 'suggest-gap')) return
    await this.queue.enqueue({ module: 'notes', kind: 'suggest-gap', targetId: gapId, parentId: gap.documentId, label: `${document.title} — suggest missing content` })
  }

  // ---------- Job execution ----------

  async markTarget(kind: JobKind, targetId: string, state: TargetState, error?: string): Promise<void> {
    if (kind === 'generate-document' || kind === 'transform-document') {
      if (kind === 'transform-document' && (state === 'failed' || state === 'cancelled')) {
        // A page left "processing" by an interrupted transformation goes back to waiting; finished pages are kept.
        await this.ctx.db
          .update(documentPages)
          .set({ status: 'imported' })
          .where(and(eq(documentPages.documentId, targetId), inArray(documentPages.status, ['queued', 'processing'])))
      }
      this.notes.changed(targetId)
      return
    }
    if (kind !== 'extract-page') {
      const parentId = kind === 'analyze-document' ? targetId : kind === 'analyze-page' ? (await this.ctx.db.select().from(documentPages).where(eq(documentPages.id, targetId)))[0]?.documentId : (await this.ctx.db.select().from(documentGaps).where(eq(documentGaps.id, targetId)))[0]?.documentId
      if (parentId) this.notes.changed(parentId)
      return
    }
    const [row] = await this.ctx.db.select().from(documentPages).where(eq(documentPages.id, targetId))
    if (!row) return
    const status: PageStatus = state === 'cancelled' ? (row.content !== null ? 'processed' : 'imported') : state
    await this.ctx.db.update(documentPages).set({ status, error: state === 'failed' ? (error ?? null) : null }).where(eq(documentPages.id, targetId))
    this.notes.changed(row.documentId)
  }

  async run(job: ProcessingJob, ai: ActiveAI, context: JobContext): Promise<void> {
    switch (job.kind) {
      case 'analyze-page':
        await this.runPageAnalysis(await this.notes.pageRow(job.targetId), ai, context)
        return
      case 'analyze-document':
        await this.runDocumentAnalysis(job.targetId, ai, context)
        return
      case 'extract-page':
        await this.runExtraction(job.targetId, ai, context)
        return
      case 'suggest-gap':
        await this.runGapSuggestion(job.targetId, ai, context)
        return
      case 'generate-document':
        await this.runFinalDocument(job.targetId, context)
        return
      case 'transform-document':
        await this.runTransform(job.targetId, ai, context)
        return
      default:
        throw new AppError('UNKNOWN', undefined, `Unsupported job kind ${job.kind}`)
    }
  }

  private async runPageAnalysis(page: PageRow, ai: ActiveAI, context: JobContext): Promise<PageAnalysis> {
    await context.stage('analyzing_page')
    const document = await this.notes.get(page.documentId)
    const image = await prepareForAI(await this.ctx.store.read(page.storedPath), page.rotation, 1600)
    const prompt = buildPageAnalysisPrompt({ documentTitle: document.title, language: document.language, documentKind: document.options.documentKind })
    const result = await this.ctx.providers
      .get(ai.provider)
      .generateStructuredOutput({ system: prompt.system, prompt: prompt.full, images: [{ mime: 'image/jpeg', data: image }], signal: context.signal, onWait: context.waiting }, ai.config)
    const analysis = parsePageAnalysisOutput(result.json, freshHash(page), result.model)
    await this.notes.storeAnalysis(page.id, analysis)
    return analysis
  }

  private async runDocumentAnalysis(documentId: string, ai: ActiveAI, context: JobContext): Promise<void> {
    await context.stage('reconstructing_order')
    const document = await this.notes.get(documentId)
    // Page analyses may still be running in other queue slots: wait for them, but never for ever.
    let rows = await this.notes.pageRows(documentId)
    for (let tick = 0; rows.some((row) => !hasFreshAnalysis(row)); tick++) {
      const active = (await this.queue.activeJobsFor(documentId)).filter((job) => job.kind === 'analyze-page')
      if (!active.length || tick > 1800) {
        const missing = rows.filter((row) => !hasFreshAnalysis(row)).length
        throw new AppError('VALIDATION', `${missing} page${missing === 1 ? '' : 's'} could not be analysed. Retry the failed page analyses from Processing History, then analyse the document again.`)
      }
      await sleep(1000, context.signal)
      if (context.signal.aborted) throw new AppError('CANCELLED')
      rows = await this.notes.pageRows(documentId)
    }

    const inputHash = currentInputHash(rows)
    const pages: AnalyzedPage[] = rows.map((row, importIndex) => ({
      id: row.id,
      position: row.position,
      importIndex,
      locked: row.positionLocked,
      analysis: parseJson<PageAnalysis>(row.analysisJson, {} as PageAnalysis)
    }))
    const prompt = buildDocumentAnalysisPrompt({
      documentTitle: document.title,
      pages: pages.map((page, index) => ({ label: pageLabel(index), importIndex: page.importIndex, currentPosition: page.position, locked: page.locked, analysis: page.analysis }))
    })
    const result = await this.ctx.providers.get(ai.provider).generateStructuredOutput({ system: prompt.system, prompt: prompt.full, images: [], signal: context.signal, onWait: context.waiting }, ai.config)
    await context.stage('detecting_gaps')
    const parsed = applyDetectedNumbers(pages, parseDocumentAnalysisOutput(result.json, pages))

    await this.ctx.db.delete(documentAnalyses).where(eq(documentAnalyses.documentId, documentId))
    await this.ctx.db.insert(documentAnalyses).values({
      id: newId(),
      documentId,
      subject: parsed.subject,
      outlineJson: JSON.stringify(parsed.outline),
      proposalJson: JSON.stringify(parsed.proposal),
      overallConfidence: parsed.overallConfidence,
      notes: parsed.notes,
      inputHash,
      model: result.model,
      createdAt: now()
    })

    // Open gaps from earlier runs are replaced; gaps the user already judged are kept and not duplicated.
    await this.ctx.db.delete(documentGaps).where(and(eq(documentGaps.documentId, documentId), eq(documentGaps.status, 'open')))
    const kept = await this.ctx.db.select().from(documentGaps).where(eq(documentGaps.documentId, documentId))
    for (const gap of parsed.gaps) {
      if (kept.some((row) => row.afterPageId === gap.afterPageId && row.beforePageId === gap.beforePageId)) continue
      await this.ctx.db.insert(documentGaps).values({ id: newId(), documentId, ...gap, status: 'open', inputHash, createdAt: now() })
    }
    await this.notes.touch(documentId)
    this.notes.changed(documentId)
  }

  /**
   * The extraction prompt of one page, with the context of the analysis stage: the single builder used both for the
   * request and for its preview, so the preview is always what is sent. `options` previews unsaved options.
   */
  private async extractionPrompt(pageId: string, options?: NotesProcessingOptions): Promise<BuiltPrompt> {
    const page = await this.notes.pageRow(pageId)
    const document = await this.notes.get(page.documentId)
    const rows = await this.notes.pageRows(page.documentId)
    const index = rows.findIndex((row) => row.id === pageId)
    const analysisOf = (row: PageRow | undefined) => (row ? parseJson<PageAnalysis | null>(row.analysisJson, null) : null)
    const documentAnalysis = await this.latestAnalysis(page.documentId)
    return buildNotesPrompt({
      documentTitle: document.title,
      language: document.language,
      pageNumber: index + 1,
      totalPages: rows.length,
      options: options ?? document.options,
      context: {
        subject: documentAnalysis?.subject,
        outline: documentAnalysis?.outline,
        thisPage: analysisOf(page),
        previous: analysisOf(rows[index - 1]),
        next: analysisOf(rows[index + 1])
      }
    })
  }

  /** Prompt of one pipeline stage for a document, as it would be sent now. */
  async previewPrompt(documentId: string, stage: PromptStageId, pageId?: string, options?: NotesProcessingOptions): Promise<BuiltPrompt> {
    const document = await this.notes.get(documentId)
    const effective = options ?? document.options
    const rows = await this.notes.pageRows(documentId)
    if (stage === 'page') return buildPageAnalysisPrompt({ documentTitle: document.title, language: document.language, documentKind: effective.documentKind })
    if (stage === 'document') {
      const imports = new Map([...rows].sort((a, b) => a.createdAt - b.createdAt || a.position - b.position).map((row, index) => [row.id, index]))
      const analysed = rows
        .map((row, position) => ({ row, position, analysis: parseJson<PageAnalysis | null>(row.analysisJson, null) }))
        .filter((item): item is typeof item & { analysis: PageAnalysis } => item.analysis !== null)
      return buildDocumentAnalysisPrompt({
        documentTitle: document.title,
        pages: analysed.map((item, order) => ({ label: pageLabel(order), importIndex: imports.get(item.row.id) ?? item.position, currentPosition: item.position, locked: item.row.positionLocked, analysis: item.analysis }))
      })
    }
    const target = rows.find((row) => row.id === pageId) ?? rows[0]
    if (target) return this.extractionPrompt(target.id, effective)
    return buildNotesPrompt({ documentTitle: document.title, language: document.language, pageNumber: 1, totalPages: 1, options: effective })
  }

  private async runExtraction(pageId: string, ai: ActiveAI, context: JobContext): Promise<void> {
    let page = await this.notes.pageRow(pageId)

    // Context first: analyse this page if its analysis is missing or stale (cached otherwise).
    if (!hasFreshAnalysis(page)) {
      await this.runPageAnalysis(page, ai, context)
      page = await this.notes.pageRow(pageId)
    }
    await context.stage('extracting')
    const image = await prepareForAI(await this.ctx.store.read(page.storedPath), page.rotation)
    const prompt = await this.extractionPrompt(pageId)
    const result = await this.ctx.providers
      .get(ai.provider)
      .processImage({ system: prompt.system, prompt: prompt.full, images: [{ mime: 'image/jpeg', data: image }], signal: context.signal, onWait: context.waiting }, ai.config)
    await context.stage('validating')
    const content = normalizeNotesOutput(result.text)
    await this.ctx.db
      .update(documentPages)
      .set({ content, extractedContent: content, status: 'processed', error: null, updatedAt: now() })
      .where(eq(documentPages.id, pageId))
    await this.notes.touch(page.documentId)
    this.notes.changed(page.documentId)
  }

  /** Renders every page, in order, as one PDF version (tasks created by earlier versions of the app). No AI request. */
  private async runFinalDocument(documentId: string, context: JobContext): Promise<void> {
    await context.stage('rendering')
    await this.notes.generateDocument(documentId, 'pdf')
    this.notes.changed(documentId)
  }

  // ---------- Whole-document transformation ----------

  /**
   * One job, one document. Stages and their share of the progress bar (TRANSFORM_STAGES): preparation, reading and
   * reconstruction of the pages in order, verification of the exercises, structuring, PDF generation and validation.
   * Each stage reports progress from completed work only. Pages already reconstructed are reused, so a retry or a
   * resume never sends them to the AI again.
   */
  private async runTransform(documentId: string, ai: ActiveAI, context: JobContext): Promise<void> {
    const at = (stage: keyof typeof TRANSFORM_STAGES, done: number) => TRANSFORM_STAGES[stage].from + (TRANSFORM_STAGES[stage].to - TRANSFORM_STAGES[stage].from) * Math.min(1, done)

    // 1. Preparation and validation of the source pages.
    await context.progress(at('preparing', 0), 'preparing')
    const document = await this.notes.get(documentId)
    let rows = await this.notes.pageRows(documentId)
    if (rows.length === 0) throw new AppError('VALIDATION', 'This document has no pages to transform.')
    for (const row of rows) {
      const data = await this.ctx.store.read(row.storedPath).catch(() => null)
      if (!data?.length) throw new AppError('CORRUPTED_FILE', `Page ${row.position + 1} of the source is missing or empty. Replace it in the document's Pages step, then resume.`)
    }
    await context.progress(at('preparing', 1), 'reading')

    // 2. Reading and reconstruction, page by page in reading order, each with the context of the pages before it.
    for (let index = 0; index < rows.length; index++) {
      if (rows[index].status !== 'processed' || rows[index].content === null) {
        await this.transformPage(rows, index, document, ai, context)
        rows = await this.notes.pageRows(documentId)
      }
      await context.progress(at('reading', (index + 1) / rows.length), 'reading')
    }

    // 3. Independent verification of every exercise not verified yet (text only, in batches).
    await context.progress(at('verifying', 0), 'verifying')
    const pending = findExercises(rows.map((row) => row.content ?? '')).filter((group) => !group.verified)
    const batches: ExerciseGroup[][] = []
    for (let start = 0; start < pending.length; start += VERIFICATION_BATCH) batches.push(pending.slice(start, start + VERIFICATION_BATCH))
    for (let index = 0; index < batches.length; index++) {
      await this.verifyExercises(documentId, document, batches[index], ai, context)
      await context.progress(at('verifying', (index + 1) / batches.length), 'verifying')
    }

    // 4. Structuring: one document with a cover and a table of contents when it has chapters.
    await context.progress(at('structuring', 0), 'structuring')
    rows = await this.notes.pageRows(documentId)
    const assembled = assembleDocument(rows.map((row) => row.content ?? ''))
    const sections = assembled.split('\n').filter((line) => /^#{1,3}\s/.test(line)).length
    const current = await this.notes.get(documentId)
    await this.notes.update({
      id: documentId,
      pdfSettings: { ...current.pdfSettings, title: current.pdfSettings.title.trim() || current.title, coverPage: true, tableOfContents: sections >= 3 }
    })
    await context.progress(at('structuring', 1), 'rendering')

    // 5. One PDF of the whole document, validated and stored; only then does the job complete (100%).
    await this.notes.generateDocument(documentId, 'pdf', () => context.progress(at('rendering', 0.6), 'validating'))
    await context.progress(at('rendering', 1), 'validating')
    this.notes.changed(documentId)
  }

  /** Reads and reconstructs one page with the shared document context, and stores its content. */
  private async transformPage(rows: PageRow[], index: number, document: NotesDocument, ai: ActiveAI, context: JobContext): Promise<void> {
    const row = rows[index]
    const previous = rows.slice(0, index).map((item) => item.content ?? '').filter((content) => content.trim())
    const prompt = buildNotesPrompt({
      documentTitle: document.title,
      language: document.language,
      pageNumber: index + 1,
      totalPages: rows.length,
      options: document.options,
      context: { document: documentContextFrom(previous) }
    })
    await this.ctx.db.update(documentPages).set({ status: 'processing', error: null }).where(eq(documentPages.id, row.id))
    this.notes.changed(row.documentId)
    let content: string | null = null
    try {
      const image = await prepareForAI(await this.ctx.store.read(row.storedPath), row.rotation)
      for (let attempt = 0; content === null; attempt++) {
        try {
          const result = await this.ctx.providers
            .get(ai.provider)
            .processImage({ system: prompt.system, prompt: prompt.full, images: [{ mime: 'image/jpeg', data: image }], signal: context.signal, onWait: context.waiting }, ai.config)
          content = normalizeNotesOutput(result.text)
        } catch (error) {
          const code = toAppError(error).code
          // An unreadable or refused page does not stop the document: it is kept as a visible "to review" section.
          if (code === 'INVALID_AI_OUTPUT' && attempt === 0) continue
          if (code === 'INVALID_AI_OUTPUT' || code === 'CONTENT_BLOCKED') {
            content = `[[review: Scantra AI could not read page ${index + 1} of the source. Check the original page.]]`
          } else throw error
        }
      }
    } catch (error) {
      const appError = toAppError(error)
      await this.ctx.db
        .update(documentPages)
        .set({ status: appError.code === 'CANCELLED' ? 'imported' : 'failed', error: appError.code === 'CANCELLED' ? null : appError.message })
        .where(eq(documentPages.id, row.id))
      this.notes.changed(row.documentId)
      throw error
    }
    await this.ctx.db
      .update(documentPages)
      .set({ content, extractedContent: content, status: 'processed', error: null, updatedAt: now() })
      .where(eq(documentPages.id, row.id))
    await this.notes.touch(row.documentId)
    this.notes.changed(row.documentId)
  }

  /** Verifies one batch of exercises independently and writes the verified corrections into their pages. */
  private async verifyExercises(documentId: string, document: NotesDocument, batch: ExerciseGroup[], ai: ActiveAI, context: JobContext): Promise<void> {
    const language = LANGUAGES.find((item) => item.code === document.language && item.code !== 'auto')?.label ?? null
    const prompt = buildVerificationPrompt({
      documentTitle: document.title,
      language,
      exercises: batch.map((group) => ({ id: group.id, question: group.question, original: group.original, proposed: group.proposed }))
    })
    const result = await this.ctx.providers
      .get(ai.provider)
      .generateStructuredOutput({ system: prompt.system, prompt: prompt.full, images: [], signal: context.signal, onWait: context.waiting }, ai.config)
    const results = parseVerificationOutput(result.json, batch.map((group) => group.id))
    if (results.size === 0) return
    // Re-read the pages: group ids are positional and stay stable, line positions are taken from the current text.
    const rows = await this.notes.pageRows(documentId)
    const pages = rows.map((row) => row.content ?? '')
    const updated = applyVerification(pages, findExercises(pages), results)
    for (let index = 0; index < rows.length; index++) {
      if (updated[index] === pages[index]) continue
      await this.ctx.db.update(documentPages).set({ content: updated[index], updatedAt: now() }).where(eq(documentPages.id, rows[index].id))
    }
    this.notes.changed(documentId)
  }

  private async runGapSuggestion(gapId: string, ai: ActiveAI, context: JobContext): Promise<void> {
    await context.stage('structuring')
    const gap = await this.gapRow(gapId)
    const document = await this.notes.get(gap.documentId)
    const analysis = await this.latestAnalysis(gap.documentId)
    const excerpt = async (pageId: string | null, tail: boolean): Promise<string | null> => {
      if (!pageId) return null
      const [row] = await this.ctx.db.select().from(documentPages).where(eq(documentPages.id, pageId))
      const text = row?.content ?? parseJson<PageAnalysis | null>(row?.analysisJson, null)?.summary ?? null
      if (!text) return null
      return tail ? text.slice(-700) : text.slice(0, 700)
    }
    const prompt = buildGapSuggestionPrompt({
      documentTitle: document.title,
      subject: analysis?.subject ?? '',
      description: gap.description,
      evidence: gap.evidence,
      suspectedTopic: gap.suspectedTopic,
      beforeExcerpt: await excerpt(gap.afterPageId, true),
      afterExcerpt: await excerpt(gap.beforePageId, false)
    })
    const result = await this.ctx.providers.get(ai.provider).generateStructuredOutput({ system: prompt.system, prompt: prompt.full, images: [], signal: context.signal, onWait: context.waiting }, ai.config)
    const root = (result.json && typeof result.json === 'object' ? result.json : {}) as Record<string, unknown>
    const content = typeof root.content === 'string' ? root.content.trim() : ''
    if (!content) throw new AppError('INVALID_AI_OUTPUT', 'The AI did not return a suggestion.')
    const suggestion: GapSuggestion = {
      content: content.slice(0, 6000),
      rationale: typeof root.rationale === 'string' ? root.rationale.trim().slice(0, 1000) : '',
      confidence: root.confidence === 'high' || root.confidence === 'medium' ? root.confidence : 'low',
      model: result.model,
      createdAt: now()
    }
    await this.ctx.db.update(documentGaps).set({ suggestionJson: JSON.stringify(suggestion) }).where(eq(documentGaps.id, gapId))
    this.notes.changed(gap.documentId)
  }

  // ---------- Analysis results ----------

  private async latestAnalysisRow(documentId: string): Promise<AnalysisRow | undefined> {
    const [row] = await this.ctx.db.select().from(documentAnalyses).where(eq(documentAnalyses.documentId, documentId)).orderBy(desc(documentAnalyses.createdAt)).limit(1)
    return row
  }

  async latestAnalysis(documentId: string): Promise<DocumentAnalysis | null> {
    const row = await this.latestAnalysisRow(documentId)
    if (!row) return null
    const rows = await this.notes.pageRows(documentId)
    const currentHash = currentInputHash(rows)
    return {
      id: row.id,
      documentId,
      subject: row.subject,
      outline: parseJson<string[]>(row.outlineJson, []),
      proposal: parseJson<DocumentAnalysis['proposal']>(row.proposalJson, []).filter((entry) => rows.some((page) => page.id === entry.pageId)),
      overallConfidence: row.overallConfidence as DocumentAnalysis['overallConfidence'],
      notes: row.notes,
      inputHash: row.inputHash,
      stale: row.inputHash !== currentHash,
      model: row.model,
      createdAt: row.createdAt
    }
  }

  /** Applies the proposed order; locked pages keep their place. The user triggers this explicitly. */
  async applyProposedOrder(documentId: string): Promise<void> {
    const analysis = await this.latestAnalysis(documentId)
    if (!analysis) throw new AppError('VALIDATION', 'Analyse the document first to get a proposed order.')
    const rows = await this.notes.pageRows(documentId)
    const order = reconcileOrder(rows.map((row) => ({ id: row.id, locked: row.positionLocked })), analysis.proposal)
    await this.notes.reorderPages(documentId, order)
  }

  async gaps(documentId: string): Promise<GapAlert[]> {
    const rows = await this.ctx.db.select().from(documentGaps).where(eq(documentGaps.documentId, documentId)).orderBy(desc(documentGaps.createdAt))
    const pages = await this.notes.pageRows(documentId)
    const position = (pageId: string | null) => (pageId ? pages.findIndex((page) => page.id === pageId) : -1)
    return rows.map(toGap).sort((a, b) => position(a.afterPageId) - position(b.afterPageId))
  }

  private async gapRow(gapId: string): Promise<GapRow> {
    const [row] = await this.ctx.db.select().from(documentGaps).where(eq(documentGaps.id, gapId))
    if (!row) throw new AppError('NOT_FOUND', 'This alert no longer exists.')
    return row
  }

  async updateGap(gapId: string, status: GapStatus): Promise<GapAlert> {
    const row = await this.gapRow(gapId)
    await this.ctx.db.update(documentGaps).set({ status }).where(eq(documentGaps.id, gapId))
    this.notes.changed(row.documentId)
    return toGap(await this.gapRow(gapId))
  }

  /**
   * Appends the AI suggestion to the page before the gap as a clearly labelled block. Only reachable through an
   * explicit user confirmation; the suggestion is never merged automatically.
   */
  async insertGapSuggestion(gapId: string): Promise<DocumentPage> {
    const gap = await this.gapRow(gapId)
    const suggestion = parseJson<GapSuggestion | null>(gap.suggestionJson, null)
    if (!suggestion) throw new AppError('VALIDATION', 'Generate a suggestion first.')
    const targetId = gap.afterPageId ?? gap.beforePageId
    if (!targetId) throw new AppError('VALIDATION', 'This alert is not attached to a page.')
    const page = await this.notes.pageRow(targetId)
    const block = [
      ':::ai-suggestion Possible missing content' + (gap.suspectedTopic ? ` — ${gap.suspectedTopic}` : ''),
      suggestion.content.trim(),
      '',
      `*Why the AI suggests this (${suggestion.confidence} confidence): ${suggestion.rationale || gap.description}*`,
      ':::'
    ].join('\n')
    const content = gap.afterPageId ? `${(page.content ?? '').trimEnd()}\n\n${block}\n` : `${block}\n\n${page.content ?? ''}`
    const updated = await this.notes.updatePageContent(page.id, content.trim())
    await this.ctx.db.update(documentGaps).set({ status: 'resolved' }).where(eq(documentGaps.id, gapId))
    this.notes.changed(gap.documentId)
    return updated
  }

  async pipelineStatus(documentId: string): Promise<PipelineStatus> {
    const rows = await this.notes.pageRows(documentId)
    const analysis = await this.latestAnalysis(documentId)
    const gaps = await this.ctx.db.select().from(documentGaps).where(and(eq(documentGaps.documentId, documentId), eq(documentGaps.status, 'open')))
    const active = await this.queue.activeJobsFor(documentId)
    return {
      documentId,
      pageCount: rows.length,
      analyzedPages: rows.filter(hasFreshAnalysis).length,
      extractedPages: rows.filter((row) => row.status === 'processed').length,
      hasDocumentAnalysis: analysis !== null,
      analysisStale: analysis?.stale ?? false,
      openGaps: gaps.length,
      activeJobs: active.map((job) => ({ id: job.id, kind: job.kind, targetId: job.targetId, stage: job.stage, progress: job.progress, label: job.label })),
      conversion: await this.conversionStatus(documentId)
    }
  }

  /**
   * State of the latest whole-document transformation, read from its job: the backend's record is the source of truth,
   * so the screen finds the same state after navigating away, reconnecting or restarting the app.
   */
  private async conversionStatus(documentId: string): Promise<ConversionStatus | null> {
    const job = await this.queue.latestJob(documentId, 'transform-document')
    if (!job) return null
    const startedAt = job.startedAt ?? job.createdAt
    let versionId: string | null = null
    if (job.status === 'completed') {
      const [version] = await this.ctx.db
        .select({ id: documentVersions.id, createdAt: documentVersions.createdAt })
        .from(documentVersions)
        .where(and(eq(documentVersions.documentId, documentId), eq(documentVersions.format, 'pdf')))
        .orderBy(desc(documentVersions.createdAt))
        .limit(1)
      versionId = version && version.createdAt >= startedAt ? version.id : null
    }
    const interrupted = job.status === 'failed' && job.errorCode === 'CANCELLED' && /interrupted/i.test(job.errorMessage ?? '')
    return {
      jobId: job.id,
      state: job.status === 'queued' || job.status === 'processing' ? 'running' : job.status === 'completed' ? 'done' : interrupted ? 'interrupted' : 'failed',
      stage: job.stage,
      progress: job.status === 'completed' ? 1 : job.progress,
      startedAt,
      versionId,
      error: job.status === 'cancelled' ? 'The transformation was stopped.' : job.errorMessage
    }
  }

  /** Pages as DTOs; exposed for handlers that need both the page list and pipeline state. */
  async pagesWithState(documentId: string): Promise<DocumentPage[]> {
    return (await this.notes.pageRows(documentId)).map(toPage)
  }
}
