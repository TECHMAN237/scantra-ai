import { asc, desc, eq } from 'drizzle-orm'
import { documentPages, documentVersions, notesDocuments } from '@infra/database/schema'
import { extensionFor, inspectImage, validateIncoming } from '@infra/storage/image'
import { notesDir, safeFileName } from '@infra/storage/file-store'
import { headerFooterTemplates, loadKatexAssets, renderDocumentHtml } from '@infra/pdf/html-renderer'
import { buildDocx } from '@infra/export/docx'
import type {
  ContentCheck,
  DocumentPage,
  DocumentVersion,
  ExportFormat,
  IncomingFile,
  NotesDocument,
  NotesProcessingOptions,
  PageAnalysis,
  PageStatus,
  PdfSettings
} from '@shared/types'
import type { PageImportResult } from '@shared/ipc'
import { DEFAULT_NOTES_OPTIONS, DEFAULT_PDF_SETTINGS } from '@shared/constants'
import { AppError, toAppError } from '@shared/errors'
import { findDuplicate, insertIntoOrder, isPermutation } from '@core/notes/content'
import { assembleDocument } from '@core/notes/assemble'
import { parseDocument, walkBlocks } from '@core/document/ir'
import { inspectRenderedHtml, validatePdf } from '@infra/pdf/validate'
import { ACADEMIC_INSTRUCTION_VERSION } from '@core/processing/academic-instruction'
import { checkDocument } from '@core/document/checks'
import { newId, now, parseJson, type AppContext } from './context'
import type { JobQueue } from './job-queue'
import type { SettingsService } from './settings-service'

export type PageRow = typeof documentPages.$inferSelect

/** A short, distinctive excerpt of a page's content, used to check it reached the assembled document. */
function fingerprint(content: string): string {
  const line = content
    .split('\n')
    .map((item) => item.trim())
    // Headings are skipped: assembly may change their level.
    .find((item) => item.length >= 12 && !/^(:::|```|~~~|\$\$|\||#)/.test(item))
  return (line ?? content.trim()).slice(0, 40)
}

function countSections(ir: ReturnType<typeof parseDocument>): number {
  let sections = 0
  walkBlocks(ir.blocks, (block) => {
    if (block.type === 'heading' && block.level <= 3) sections++
  })
  return sections
}
type DocumentRow = typeof notesDocuments.$inferSelect

/** Options saved by earlier versions used three switches; they map onto the closest processing mode. */
export function readOptions(json: string | null | undefined): NotesProcessingOptions {
  const stored = parseJson<Partial<NotesProcessingOptions> & { structure?: boolean; correctLanguage?: boolean; organize?: boolean }>(json, {})
  if (!stored.mode) {
    stored.mode = stored.organize ? 'enhanced' : stored.structure ? 'structure' : stored.correctLanguage ? 'clean' : stored.structure === false ? 'faithful' : DEFAULT_NOTES_OPTIONS.mode
  }
  return {
    mode: stored.mode,
    documentKind: stored.documentKind ?? DEFAULT_NOTES_OPTIONS.documentKind,
    customInstructions: stored.customInstructions ?? '',
    marginNotes: stored.marginNotes ?? DEFAULT_NOTES_OPTIONS.marginNotes,
    redrawDiagrams: stored.redrawDiagrams ?? DEFAULT_NOTES_OPTIONS.redrawDiagrams
  }
}

export const toPage = (row: PageRow): DocumentPage => ({
  id: row.id,
  documentId: row.documentId,
  position: row.position,
  originalFileName: row.originalFileName,
  mime: row.mime,
  size: row.size,
  width: row.width,
  height: row.height,
  rotation: row.rotation,
  positionLocked: row.positionLocked,
  analysis: parseJson<PageAnalysis | null>(row.analysisJson, null),
  status: row.status as PageStatus,
  content: row.content,
  extractedContent: row.extractedContent,
  error: row.error,
  duplicateOfPageId: row.duplicateOfPageId,
  duplicateKind: row.duplicateKind as DocumentPage['duplicateKind'],
  sourcePageNumber: row.sourcePageNumber,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
})

const toVersion = (row: typeof documentVersions.$inferSelect): DocumentVersion => ({
  id: row.id,
  documentId: row.documentId,
  versionNumber: row.versionNumber,
  format: row.format as ExportFormat,
  pageCount: row.pageCount,
  settings: { ...DEFAULT_PDF_SETTINGS, ...parseJson<Partial<PdfSettings>>(row.settingsJson, {}) },
  options: readOptions(row.optionsJson),
  size: row.size,
  createdAt: row.createdAt
})

/** Intelligent Notes: documents, their pages, content and generated PDF/Word versions. */
export class NotesService {
  constructor(
    private readonly ctx: AppContext,
    private readonly settings: SettingsService,
    private readonly queue: JobQueue
  ) {}

  changed(documentId: string): void {
    this.ctx.emit({ type: 'invalidate', scope: 'notes', id: documentId })
  }

  // ---------- Documents ----------

  async toDocument(row: DocumentRow): Promise<NotesDocument> {
    const pages = await this.ctx.db.select({ status: documentPages.status }).from(documentPages).where(eq(documentPages.documentId, row.id))
    const versions = await this.ctx.db.select({ id: documentVersions.id }).from(documentVersions).where(eq(documentVersions.documentId, row.id))
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      language: row.language,
      options: readOptions(row.optionsJson),
      pdfSettings: { ...DEFAULT_PDF_SETTINGS, ...parseJson<Partial<PdfSettings>>(row.pdfSettingsJson, {}) },
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      pageCount: pages.length,
      processedPageCount: pages.filter((page) => page.status === 'processed').length,
      versionCount: versions.length
    }
  }

  async documentRow(id: string): Promise<DocumentRow> {
    const [row] = await this.ctx.db.select().from(notesDocuments).where(eq(notesDocuments.id, id))
    if (!row) throw new AppError('NOT_FOUND', 'This document no longer exists.')
    return row
  }

  async list(): Promise<NotesDocument[]> {
    const rows = await this.ctx.db.select().from(notesDocuments).orderBy(desc(notesDocuments.updatedAt))
    return Promise.all(rows.map((row) => this.toDocument(row)))
  }

  async get(id: string): Promise<NotesDocument> {
    return this.toDocument(await this.documentRow(id))
  }

  async create(input: { title: string; description: string; language: string }): Promise<NotesDocument> {
    const general = await this.settings.getGeneral()
    const id = newId()
    const pdfSettings: PdfSettings = { ...DEFAULT_PDF_SETTINGS, ...general.defaultPdf, title: input.title }
    await this.ctx.db.insert(notesDocuments).values({
      id,
      title: input.title,
      description: input.description,
      language: input.language || general.defaultLanguage,
      optionsJson: JSON.stringify(DEFAULT_NOTES_OPTIONS),
      pdfSettingsJson: JSON.stringify(pdfSettings),
      createdAt: now(),
      updatedAt: now()
    })
    this.changed(id)
    return this.get(id)
  }

  async update(input: {
    id: string
    title?: string
    description?: string
    language?: string
    options?: NotesProcessingOptions
    pdfSettings?: PdfSettings
  }): Promise<NotesDocument> {
    await this.documentRow(input.id)
    await this.ctx.db
      .update(notesDocuments)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.options ? { optionsJson: JSON.stringify(input.options) } : {}),
        ...(input.pdfSettings ? { pdfSettingsJson: JSON.stringify(input.pdfSettings) } : {}),
        updatedAt: now()
      })
      .where(eq(notesDocuments.id, input.id))
    this.changed(input.id)
    return this.get(input.id)
  }

  /** Deletes a document with its pages, versions and files. Called only after explicit user confirmation. */
  async delete(id: string): Promise<void> {
    await this.documentRow(id)
    await this.ctx.db.delete(notesDocuments).where(eq(notesDocuments.id, id))
    await this.ctx.store.remove(notesDir(id))
    this.changed(id)
  }

  async touch(documentId: string): Promise<void> {
    await this.ctx.db.update(notesDocuments).set({ updatedAt: now() }).where(eq(notesDocuments.id, documentId))
  }

  // ---------- Pages ----------

  pageRows(documentId: string): Promise<PageRow[]> {
    return this.ctx.db.select().from(documentPages).where(eq(documentPages.documentId, documentId)).orderBy(asc(documentPages.position))
  }

  async pageRow(pageId: string): Promise<PageRow> {
    const [row] = await this.ctx.db.select().from(documentPages).where(eq(documentPages.id, pageId))
    if (!row) throw new AppError('NOT_FOUND', 'This page no longer exists.')
    return row
  }

  async pages(documentId: string): Promise<DocumentPage[]> {
    return (await this.pageRows(documentId)).map(toPage)
  }

  async applyOrder(pageIds: string[]): Promise<void> {
    for (let index = 0; index < pageIds.length; index++) {
      await this.ctx.db.update(documentPages).set({ position: index }).where(eq(documentPages.id, pageIds[index]))
    }
  }

  /** Validates, fingerprints and stores one image as a new page. Invalid files are reported, never thrown away silently. */
  async importPage(documentId: string, file: IncomingFile, insertAt?: number): Promise<PageImportResult> {
    await this.documentRow(documentId)
    let inspected
    try {
      inspected = await inspectImage(file.data)
    } catch (error) {
      return { page: null, rejectedReason: toAppError(error).message }
    }
    const existing = await this.pageRows(documentId)
    const duplicate = findDuplicate(inspected, existing)
    const id = newId()
    const base = notesDir(documentId)
    const storedName = safeFileName(file.name, 'page').replace(/\.[a-z0-9]+$/i, '') + extensionFor[inspected.mime]
    const storedPath = `${base}/original-pages/${id}-${storedName}`
    const thumbPath = `${base}/thumbnails/${id}.jpg`
    await this.ctx.store.writeNew(storedPath, file.data)
    await this.ctx.store.writeNew(thumbPath, inspected.thumbnail)

    await this.ctx.db.insert(documentPages).values({
      id,
      documentId,
      position: existing.length,
      originalFileName: file.name,
      storedPath,
      thumbPath,
      mime: inspected.mime,
      size: inspected.size,
      width: inspected.width,
      height: inspected.height,
      sha256: inspected.sha256,
      phash: inspected.phash,
      duplicateOfPageId: duplicate?.id ?? null,
      duplicateKind: duplicate?.kind ?? null,
      sourcePageNumber: file.sourcePageNumber ?? null,
      createdAt: now(),
      updatedAt: now()
    })
    if (insertAt !== undefined && insertAt < existing.length) {
      await this.applyOrder(insertIntoOrder(existing.map((page) => page.id), [id], insertAt))
    }
    await this.touch(documentId)
    this.changed(documentId)
    return { page: toPage(await this.pageRow(id)), rejectedReason: null }
  }

  /** Keeps a safe copy of an imported source file (for example the PDF the pages were rendered from). */
  async keepOriginal(documentId: string, file: IncomingFile): Promise<void> {
    await this.documentRow(documentId)
    const type = validateIncoming(file.data)
    const name = safeFileName(file.name, 'source').replace(/\.[a-z0-9]+$/i, '') + extensionFor[type]
    await this.ctx.store.writeNew(`${notesDir(documentId)}/source-files/${newId().slice(0, 8)}-${name}`, file.data)
  }

  async reorderPages(documentId: string, pageIds: string[]): Promise<void> {
    const current = (await this.pageRows(documentId)).map((page) => page.id)
    if (!isPermutation(current, pageIds)) {
      throw new AppError('VALIDATION', 'The page list changed in the meantime. Reload the document and try again.')
    }
    await this.applyOrder(pageIds)
    await this.touch(documentId)
    this.changed(documentId)
  }

  async rotatePage(pageId: string, rotation: number): Promise<DocumentPage> {
    const row = await this.pageRow(pageId)
    await this.ctx.db.update(documentPages).set({ rotation, updatedAt: now() }).where(eq(documentPages.id, pageId))
    this.changed(row.documentId)
    return toPage(await this.pageRow(pageId))
  }

  async setPageLock(pageId: string, locked: boolean): Promise<DocumentPage> {
    const row = await this.pageRow(pageId)
    await this.ctx.db.update(documentPages).set({ positionLocked: locked }).where(eq(documentPages.id, pageId))
    this.changed(row.documentId)
    return toPage(await this.pageRow(pageId))
  }

  async storeAnalysis(pageId: string, analysis: PageAnalysis): Promise<void> {
    const row = await this.pageRow(pageId)
    await this.ctx.db.update(documentPages).set({ analysisJson: JSON.stringify(analysis) }).where(eq(documentPages.id, pageId))
    this.changed(row.documentId)
  }

  /** Removes a page and its files, then closes the gap in the page order. Requires prior user confirmation. */
  async deletePage(pageId: string): Promise<void> {
    const row = await this.pageRow(pageId)
    if (await this.queue.hasActiveJob(pageId)) {
      throw new AppError('VALIDATION', 'This page is being processed. Cancel the task before deleting the page.')
    }
    await this.ctx.db.delete(documentPages).where(eq(documentPages.id, pageId))
    await this.ctx.db.update(documentPages).set({ duplicateOfPageId: null, duplicateKind: null }).where(eq(documentPages.duplicateOfPageId, pageId))
    await this.ctx.store.remove(row.storedPath)
    await this.ctx.store.remove(row.thumbPath)
    await this.applyOrder((await this.pageRows(row.documentId)).map((page) => page.id))
    await this.touch(row.documentId)
    this.changed(row.documentId)
  }

  /**
   * Swaps the image of a page. The previous image is moved to a "replaced" folder rather than deleted,
   * and the page's analysis and transcription are cleared because they no longer match the image.
   */
  async replacePage(pageId: string, file: IncomingFile): Promise<PageImportResult> {
    const row = await this.pageRow(pageId)
    if (await this.queue.hasActiveJob(pageId)) {
      throw new AppError('VALIDATION', 'This page is being processed. Cancel the task before replacing the page.')
    }
    let inspected
    try {
      inspected = await inspectImage(file.data)
    } catch (error) {
      return { page: null, rejectedReason: toAppError(error).message }
    }
    const base = notesDir(row.documentId)
    const stamp = now()
    const storedName = safeFileName(file.name, 'page').replace(/\.[a-z0-9]+$/i, '') + extensionFor[inspected.mime]
    const storedPath = `${base}/original-pages/${row.id}-${stamp}-${storedName}`
    const thumbPath = `${base}/thumbnails/${row.id}-${stamp}.jpg`
    await this.ctx.store.writeNew(storedPath, file.data)
    await this.ctx.store.writeNew(thumbPath, inspected.thumbnail)
    await this.ctx.store.move(row.storedPath, `${base}/replaced/${row.storedPath.split('/').pop()}`)
    await this.ctx.store.remove(row.thumbPath)

    const others = (await this.pageRows(row.documentId)).filter((page) => page.id !== row.id)
    const duplicate = findDuplicate(inspected, others)
    await this.ctx.db
      .update(documentPages)
      .set({
        originalFileName: file.name,
        storedPath,
        thumbPath,
        mime: inspected.mime,
        size: inspected.size,
        width: inspected.width,
        height: inspected.height,
        rotation: 0,
        sha256: inspected.sha256,
        phash: inspected.phash,
        analysisJson: null,
        status: 'imported',
        content: null,
        extractedContent: null,
        error: null,
        duplicateOfPageId: duplicate?.id ?? null,
        duplicateKind: duplicate?.kind ?? null,
        sourcePageNumber: file.sourcePageNumber ?? null,
        updatedAt: stamp
      })
      .where(eq(documentPages.id, pageId))
    await this.touch(row.documentId)
    this.changed(row.documentId)
    return { page: toPage(await this.pageRow(pageId)), rejectedReason: null }
  }

  async updatePageContent(pageId: string, content: string): Promise<DocumentPage> {
    const row = await this.pageRow(pageId)
    await this.ctx.db
      .update(documentPages)
      .set({ content, status: row.status === 'failed' || row.status === 'imported' ? 'processed' : row.status, error: null, updatedAt: now() })
      .where(eq(documentPages.id, pageId))
    await this.touch(row.documentId)
    this.changed(row.documentId)
    return toPage(await this.pageRow(pageId))
  }

  /** Restores the text exactly as the AI produced it, discarding manual edits to this page. */
  async resetPageContent(pageId: string): Promise<DocumentPage> {
    const row = await this.pageRow(pageId)
    if (row.extractedContent === null) throw new AppError('VALIDATION', 'This page has no AI transcription to restore.')
    return this.updatePageContent(pageId, row.extractedContent)
  }

  /** Absolute path of a page image or thumbnail, for the media protocol. */
  async pageFile(pageId: string, thumbnail: boolean): Promise<{ path: string; mime: string }> {
    const row = await this.pageRow(pageId)
    return thumbnail
      ? { path: this.ctx.store.resolve(row.thumbPath), mime: 'image/jpeg' }
      : { path: this.ctx.store.resolve(row.storedPath), mime: row.mime }
  }

  // ---------- Content checks and rendering ----------

  async contentChecks(documentId: string): Promise<ContentCheck[]> {
    await this.documentRow(documentId)
    return checkDocument(await this.pageRows(documentId))
  }

  private async compose(documentId: string): Promise<{ document: NotesDocument; markdown: string; pageCount: number; settings: PdfSettings; pages: PageRow[] }> {
    const document = await this.get(documentId)
    const pages = await this.pageRows(documentId)
    // Pages are assembled, not just concatenated: content cut by a page break is joined again.
    const markdown = assembleDocument(pages.map((page) => page.content ?? ''))
    if (!markdown) {
      throw new AppError('VALIDATION', 'There is no content yet. Process at least one page before generating the document.')
    }
    const settings = { ...document.pdfSettings, title: document.pdfSettings.title.trim() || document.title }
    return { document, markdown, pageCount: pages.length, settings, pages }
  }

  private meta(settings: PdfSettings) {
    return {
      title: settings.title,
      author: settings.author.trim(),
      date: new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' })
    }
  }

  private async renderPdf(markdown: string, settings: PdfSettings, check?: (html: string) => void): Promise<Buffer> {
    const meta = this.meta(settings)
    const html = renderDocumentHtml(parseDocument(markdown), settings, meta, loadKatexAssets(this.ctx.katexDistDir))
    check?.(html)
    const templates = headerFooterTemplates(settings, meta)
    return this.ctx.renderPdf(html, {
      pageSize: settings.pageSize,
      landscape: settings.orientation === 'landscape',
      marginMm: settings.marginMm,
      displayHeaderFooter: settings.showHeader || settings.pageNumbers,
      headerTemplate: templates.header,
      footerTemplate: templates.footer
    })
  }

  /** Renders the PDF with the current content and settings without saving a version. */
  async previewPdf(documentId: string): Promise<Uint8Array> {
    const { markdown, settings } = await this.compose(documentId)
    return this.renderPdf(markdown, settings)
  }

  /**
   * Generates a new PDF or Word version. Earlier versions are kept untouched. A PDF is validated before it is stored
   * (every page's content assembled, every section rendered, a complete PDF with pages) and read back after; a file
   * failing a check is never stored as a version. `onValidating` reports the validation step to a running job.
   */
  async generateDocument(documentId: string, format: ExportFormat, onValidating?: () => Promise<void>): Promise<DocumentVersion> {
    const { document, markdown, pageCount, settings, pages } = await this.compose(documentId)
    let file: Buffer
    if (format === 'pdf') {
      const ir = parseDocument(markdown)
      const expectedSections = countSections(ir)
      file = await this.renderPdf(markdown, settings, (html) => {
        const rendered = inspectRenderedHtml(html)
        if (rendered.sections < expectedSections) {
          throw new AppError('PDF_GENERATION', 'Some sections of the document could not be laid out. Try generating it again.', `sections ${rendered.sections}/${expectedSections}`)
        }
        if (rendered.mathErrors > 0) this.ctx.logger.info(`${documentId}: ${rendered.mathErrors} formula(s) printed as source (see pre-export checks)`)
      })
      await onValidating?.()
      validatePdf(file)
      // Every page with content must be part of what was printed.
      const missing = pages.filter((page) => page.content?.trim() && !markdown.includes(fingerprint(page.content)))
      if (missing.length) {
        throw new AppError('PDF_GENERATION', 'Part of the document was not included in the PDF. Try generating it again.', `missing pages ${missing.map((page) => page.position + 1).join(',')}`)
      }
    } else {
      file = await buildDocx(parseDocument(markdown), settings, this.meta(settings))
    }
    const existing = await this.ctx.db
      .select({ versionNumber: documentVersions.versionNumber })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId))
    const versionNumber = Math.max(0, ...existing.map((row) => row.versionNumber)) + 1
    const base = notesDir(documentId)
    const filePath = `${base}/${format}-versions/v${versionNumber}.${format}`
    const contentPath = `${base}/processed-content/v${versionNumber}.md`
    await this.ctx.store.writeNew(filePath, file)
    await this.ctx.store.writeNew(contentPath, markdown)
    // Read back: the version exists only once the stored file is complete and readable.
    const stored = await this.ctx.store.read(filePath)
    if (stored.length !== file.length) throw new AppError('STORAGE', undefined, `stored ${stored.length} of ${file.length} bytes for ${filePath}`)
    const id = newId()
    await this.ctx.db.insert(documentVersions).values({
      id,
      documentId,
      versionNumber,
      format,
      pageCount,
      settingsJson: JSON.stringify(settings),
      // The instruction version makes every academic document traceable to the prompt that produced it.
      optionsJson: JSON.stringify(document.options.mode === 'academic' ? { ...document.options, instructionVersion: ACADEMIC_INSTRUCTION_VERSION } : document.options),
      pdfPath: filePath,
      contentPath,
      size: file.length,
      createdAt: now()
    })
    await this.touch(documentId)
    this.changed(documentId)
    return (await this.versions(documentId)).find((version) => version.id === id) as DocumentVersion
  }

  async versions(documentId: string): Promise<DocumentVersion[]> {
    const rows = await this.ctx.db.select().from(documentVersions).where(eq(documentVersions.documentId, documentId)).orderBy(desc(documentVersions.versionNumber))
    return rows.map(toVersion)
  }

  /** Location and naming information of a stored version file. */
  async versionFile(versionId: string): Promise<{ relativePath: string; absolutePath: string; version: DocumentVersion; documentTitle: string }> {
    const [row] = await this.ctx.db.select().from(documentVersions).where(eq(documentVersions.id, versionId))
    if (!row) throw new AppError('NOT_FOUND', 'This version no longer exists.')
    const document = await this.documentRow(row.documentId)
    return { relativePath: row.pdfPath, absolutePath: this.ctx.store.resolve(row.pdfPath), version: toVersion(row), documentTitle: document.title }
  }

  async readVersionFile(versionId: string): Promise<Uint8Array> {
    return this.ctx.store.read((await this.versionFile(versionId)).relativePath)
  }
}
