import { and, desc, eq } from 'drizzle-orm'
import { documentAnalyses, documentGaps, documentPages } from '@infra/database/schema'
import { prepareForAI } from '@infra/storage/image'
import type {
  ConversionStatus,
  DocumentAnalysis,
  DocumentPage,
  GapAlert,
  GapStatus,
  GapSuggestion,
  JobKind,
  NotesProcessingOptions,
  PageAnalysis,
  PageStatus,
  PipelineStatus,
  ProcessingJob,
  PromptStageId
} from '@shared/types'
import { AppError } from '@shared/errors'
import { normalizeNotesOutput } from '@core/notes/content'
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
  /** One-shot conversions of this session, by document id. */
  private readonly conversions = new Map<string, ConversionStatus>()
  /** Documents whose conversion is still queueing its pages: settling must wait until every page is queued. */
  private readonly enqueuing = new Set<string>()

  constructor(
    private readonly ctx: AppContext,
    private readonly notes: NotesService,
    private readonly settings: SettingsService,
    private readonly queue: JobQueue
  ) {
    queue.register('notes', this)
  }

  operationFor(kind: JobKind): AIOperation {
    return kind === 'extract-page' || kind === 'generate-document' ? 'notes' : 'analysis'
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
   * One-shot conversion of a scanned document: every page that is not processed yet is transcribed in the current
   * order (the import order, which for a PDF is the order of its pages), then the whole document is rendered as one
   * PDF version. No reordering, no per-page review. Calling it again resumes a failed or cancelled conversion.
   */
  async convert(documentId: string): Promise<{ queued: number }> {
    const document = await this.notes.get(documentId)
    await this.settings.requireActive('notes')
    const rows = await this.notes.pageRows(documentId)
    if (rows.length === 0) throw new AppError('VALIDATION', 'Import the pages of the document before converting it.')
    const current = this.conversions.get(documentId)
    if ((current?.state === 'transcribing' || current?.state === 'generating') && (await this.queue.activeJobsFor(documentId)).length > 0) {
      return { queued: 0 }
    }

    this.conversions.set(documentId, { state: 'transcribing', startedAt: now(), versionId: null, error: null })
    this.enqueuing.add(documentId)
    let queued = 0
    try {
      for (const row of rows) {
        if (row.status === 'processed') continue
        if (await this.queue.hasActiveJob(row.id, 'extract-page')) continue
        await this.queue.enqueue({ module: 'notes', kind: 'extract-page', targetId: row.id, parentId: documentId, label: `${document.title} — page ${row.position + 1}` })
        queued++
      }
    } finally {
      this.enqueuing.delete(documentId)
    }
    this.notes.changed(documentId)
    // Pages may all be processed already (or have finished while others were being queued).
    await this.settleConversion(documentId)
    return { queued }
  }

  /**
   * Moves a transcribing conversion forward once no page is left in the queue: on to the final PDF when every
   * page is processed, otherwise to 'failed' so the user can resume. Safe to call from concurrent job completions.
   */
  private async settleConversion(documentId: string): Promise<void> {
    const conversion = this.conversions.get(documentId)
    if (!conversion || conversion.state !== 'transcribing' || this.enqueuing.has(documentId)) return
    const active = await this.queue.activeJobsFor(documentId)
    if (active.some((job) => job.kind === 'extract-page')) return
    const rows = await this.notes.pageRows(documentId)
    // Re-checked after the awaits, with no await before the state change: only one caller can move it forward.
    if (this.conversions.get(documentId) !== conversion || conversion.state !== 'transcribing') return
    const missing = rows.filter((row) => row.status !== 'processed').length
    if (missing > 0) {
      conversion.state = 'failed'
      conversion.error = `${missing} of ${rows.length} page${rows.length === 1 ? '' : 's'} could not be transcribed. Resume the conversion to retry ${missing === 1 ? 'it' : 'them'}.`
      this.notes.changed(documentId)
      return
    }
    conversion.state = 'generating'
    this.notes.changed(documentId)
    const document = await this.notes.get(documentId)
    await this.queue.enqueue({ module: 'notes', kind: 'generate-document', targetId: documentId, parentId: documentId, label: `${document.title} — build the final PDF` })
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
    if (kind === 'generate-document') {
      const conversion = this.conversions.get(targetId)
      if (conversion && (state === 'failed' || state === 'cancelled')) {
        conversion.state = 'failed'
        conversion.error = state === 'cancelled' ? 'The final PDF was not generated: the task was cancelled.' : (error ?? 'The final PDF could not be generated.')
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
    if (state === 'failed' || state === 'cancelled') await this.settleConversion(row.documentId)
  }

  async onCompleted(job: ProcessingJob): Promise<void> {
    if (job.kind === 'extract-page') await this.settleConversion(job.parentId)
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

    // Context first: analyse this page if its analysis is missing or stale (cached otherwise). A one-shot conversion
    // keeps the import order and skips this step, so each page costs a single request.
    const converting = this.conversions.get(page.documentId)?.state === 'transcribing'
    if (!converting && !hasFreshAnalysis(page)) {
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

  /** Last step of a conversion: renders every page, in order, as one PDF version. No AI request. */
  private async runFinalDocument(documentId: string, context: JobContext): Promise<void> {
    await context.stage('rendering')
    const version = await this.notes.generateDocument(documentId, 'pdf')
    const conversion = this.conversions.get(documentId)
    if (conversion) {
      conversion.state = 'done'
      conversion.versionId = version.id
      conversion.error = null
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
      conversion: this.conversions.has(documentId) ? { ...(this.conversions.get(documentId) as ConversionStatus) } : null
    }
  }

  /** Pages as DTOs; exposed for handlers that need both the page list and pipeline state. */
  async pagesWithState(documentId: string): Promise<DocumentPage[]> {
    return (await this.notes.pageRows(documentId)).map(toPage)
  }
}
