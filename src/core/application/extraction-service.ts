import { asc, desc, eq } from 'drizzle-orm'
import { extractionRecords, formDocuments, formPages, projects, questionnaireFields } from '@infra/database/schema'
import { extensionFor, inspectImage, prepareForAI, sha256, validateIncoming, type InspectedImage } from '@infra/storage/image'
import { extractionDir, safeFileName } from '@infra/storage/file-store'
import { buildXlsx } from '@infra/export/xlsx'
import type {
  ExportEntry,
  JobKind,
  ExtractionProject,
  ExtractionRecord,
  FieldMeta,
  FieldType,
  FieldValue,
  FormDocument,
  FormStatus,
  IncomingFile,
  ProcessingJob,
  SchemaField
} from '@shared/types'
import type { FormImportResult } from '@shared/ipc'
import { AppError, toAppError } from '@shared/errors'
import { coerceValue, evaluateRecord, parseExtractionOutput, validateSchema } from '@core/extraction/validation'
import { buildCsv } from '@core/extraction/analytics'
import { buildExtractionPrompt } from '@core/processing/extraction-prompt'
import { newId, now, parseJson, type AppContext } from './context'
import type { ActiveAI, JobContext, JobQueue, JobRunner, TargetState } from './job-queue'
import type { AIOperation, SettingsService } from './settings-service'
import type { ExportService } from './export-service'

type ProjectRow = typeof projects.$inferSelect
type RecordRow = typeof extractionRecords.$inferSelect

/** Intelligent Data Extraction: projects, questionnaire schemas, forms, records and dataset exports. */
export class ExtractionService implements JobRunner {
  constructor(
    private readonly ctx: AppContext,
    private readonly settings: SettingsService,
    private readonly queue: JobQueue,
    private readonly exports: ExportService
  ) {
    queue.register('extraction', this)
  }

  private changed(projectId: string) {
    this.ctx.emit({ type: 'invalidate', scope: 'extraction', id: projectId })
  }

  // ---------- Projects and schema ----------

  private async fields(projectId: string): Promise<SchemaField[]> {
    const rows = await this.ctx.db
      .select()
      .from(questionnaireFields)
      .where(eq(questionnaireFields.projectId, projectId))
      .orderBy(asc(questionnaireFields.position))
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      label: row.label,
      type: row.type as FieldType,
      required: row.required,
      description: row.description,
      options: parseJson<string[]>(row.optionsJson, [])
    }))
  }

  private async projectRow(id: string): Promise<ProjectRow> {
    const [row] = await this.ctx.db.select().from(projects).where(eq(projects.id, id))
    if (!row) throw new AppError('NOT_FOUND', 'This project no longer exists.')
    return row
  }

  private async toProject(row: ProjectRow): Promise<ExtractionProject> {
    const forms = await this.ctx.db.select({ id: formDocuments.id }).from(formDocuments).where(eq(formDocuments.projectId, row.id))
    const records = await this.ctx.db
      .select({ id: extractionRecords.id })
      .from(extractionRecords)
      .where(eq(extractionRecords.projectId, row.id))
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      customInstructions: row.customInstructions,
      fields: await this.fields(row.id),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      formCount: forms.length,
      recordCount: records.length
    }
  }

  async list(): Promise<ExtractionProject[]> {
    const rows = await this.ctx.db.select().from(projects).orderBy(desc(projects.updatedAt))
    return Promise.all(rows.map((row) => this.toProject(row)))
  }

  async get(id: string): Promise<ExtractionProject> {
    return this.toProject(await this.projectRow(id))
  }

  async create(input: { name: string; description: string }): Promise<ExtractionProject> {
    const id = newId()
    await this.ctx.db.insert(projects).values({ id, ...input, createdAt: now(), updatedAt: now() })
    this.changed(id)
    return this.get(id)
  }

  async update(input: {
    id: string
    name?: string
    description?: string
    customInstructions?: string
    fields?: SchemaField[]
  }): Promise<ExtractionProject> {
    await this.projectRow(input.id)
    if (input.fields) {
      const fields = input.fields.map((field) => ({
        ...field,
        label: field.label.trim(),
        options: field.type === 'single_choice' || field.type === 'multiple_choice' ? field.options.map((o) => o.trim()).filter(Boolean) : []
      }))
      const problems = validateSchema(fields)
      if (problems.length) throw new AppError('VALIDATION', problems[0])
      await this.ctx.db.delete(questionnaireFields).where(eq(questionnaireFields.projectId, input.id))
      if (fields.length) {
        await this.ctx.db.insert(questionnaireFields).values(
          fields.map((field, position) => ({
            id: field.id,
            projectId: input.id,
            position,
            key: field.key,
            label: field.label,
            type: field.type,
            required: field.required,
            description: field.description,
            optionsJson: JSON.stringify(field.options)
          }))
        )
      }
    }
    await this.ctx.db
      .update(projects)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.customInstructions !== undefined ? { customInstructions: input.customInstructions } : {}),
        updatedAt: now()
      })
      .where(eq(projects.id, input.id))
    this.changed(input.id)
    return this.get(input.id)
  }

  /** Deletes a project with its forms, records and files. Called only after explicit user confirmation. */
  async delete(id: string): Promise<void> {
    await this.projectRow(id)
    await this.ctx.db.delete(projects).where(eq(projects.id, id))
    await this.ctx.store.remove(extractionDir(id))
    this.changed(id)
  }

  private async touch(projectId: string) {
    await this.ctx.db.update(projects).set({ updatedAt: now() }).where(eq(projects.id, projectId))
  }

  // ---------- Forms ----------

  async forms(projectId: string): Promise<FormDocument[]> {
    const rows = await this.ctx.db
      .select()
      .from(formDocuments)
      .where(eq(formDocuments.projectId, projectId))
      .orderBy(asc(formDocuments.createdAt))
    const result: FormDocument[] = []
    for (const row of rows) {
      const pages = await this.ctx.db.select().from(formPages).where(eq(formPages.formId, row.id)).orderBy(asc(formPages.position))
      result.push({
        id: row.id,
        projectId: row.projectId,
        originalFileName: row.originalFileName,
        size: row.size,
        status: row.status as FormStatus,
        error: row.error,
        duplicateOfFormId: row.duplicateOfFormId,
        createdAt: row.createdAt,
        pages: pages.map((page) => ({
          id: page.id,
          formId: page.formId,
          position: page.position,
          width: page.width,
          height: page.height
        }))
      })
    }
    return result
  }

  /** Stores one filled-in form: one or more page images, plus the source PDF when the pages were rendered from one. */
  async importForm(input: {
    projectId: string
    name: string
    pages: IncomingFile[]
    original?: IncomingFile
  }): Promise<FormImportResult> {
    await this.projectRow(input.projectId)
    const inspected: InspectedImage[] = []
    try {
      for (const page of input.pages) inspected.push(await inspectImage(page.data))
      if (input.original) validateIncoming(input.original.data)
    } catch (error) {
      return { form: null, rejectedReason: toAppError(error).message }
    }

    const fingerprint = input.original
      ? sha256(input.original.data)
      : sha256(Buffer.from(inspected.map((page) => page.sha256).join('')))
    const [duplicate] = (
      await this.ctx.db.select().from(formDocuments).where(eq(formDocuments.projectId, input.projectId))
    ).filter((form) => form.sha256 === fingerprint)

    const formId = newId()
    const base = `${extractionDir(input.projectId)}/forms/${formId}`
    if (input.original) {
      const type = validateIncoming(input.original.data)
      const name = safeFileName(input.original.name, 'form').replace(/\.[a-z0-9]+$/i, '') + extensionFor[type]
      await this.ctx.store.writeNew(`${base}/original-${name}`, input.original.data)
    }
    await this.ctx.db.insert(formDocuments).values({
      id: formId,
      projectId: input.projectId,
      originalFileName: input.name,
      size: input.original?.data.length ?? inspected.reduce((total, page) => total + page.size, 0),
      sha256: fingerprint,
      duplicateOfFormId: duplicate?.id ?? null,
      createdAt: now()
    })
    for (let index = 0; index < input.pages.length; index++) {
      const page = inspected[index]
      const name = safeFileName(input.pages[index].name, 'page').replace(/\.[a-z0-9]+$/i, '') + extensionFor[page.mime]
      const storedPath = `${base}/p${index + 1}-${name}`
      const thumbPath = `${base}/thumbs/p${index + 1}.jpg`
      await this.ctx.store.writeNew(storedPath, input.pages[index].data)
      await this.ctx.store.writeNew(thumbPath, page.thumbnail)
      await this.ctx.db.insert(formPages).values({
        id: newId(),
        formId,
        position: index,
        storedPath,
        thumbPath,
        mime: page.mime,
        width: page.width,
        height: page.height
      })
    }
    await this.touch(input.projectId)
    this.changed(input.projectId)
    const form = (await this.forms(input.projectId)).find((item) => item.id === formId) ?? null
    return { form, rejectedReason: null }
  }

  private async formRow(formId: string) {
    const [row] = await this.ctx.db.select().from(formDocuments).where(eq(formDocuments.id, formId))
    if (!row) throw new AppError('NOT_FOUND', 'This form no longer exists.')
    return row
  }

  /** Removes a form and its files. Records extracted from it are kept and become manual records. */
  async deleteForm(formId: string): Promise<void> {
    const row = await this.formRow(formId)
    if (await this.queue.hasActiveJob(formId)) {
      throw new AppError('VALIDATION', 'This form is being processed. Cancel the task before deleting the form.')
    }
    await this.ctx.db.delete(formDocuments).where(eq(formDocuments.id, formId))
    await this.ctx.store.remove(`${extractionDir(row.projectId)}/forms/${formId}`)
    this.changed(row.projectId)
  }

  async formPageFile(formPageId: string, thumbnail: boolean): Promise<{ path: string; mime: string }> {
    const [row] = await this.ctx.db.select().from(formPages).where(eq(formPages.id, formPageId))
    if (!row) throw new AppError('NOT_FOUND')
    return thumbnail
      ? { path: this.ctx.store.resolve(row.thumbPath), mime: 'image/jpeg' }
      : { path: this.ctx.store.resolve(row.storedPath), mime: row.mime }
  }

  // ---------- Processing ----------

  async process(projectId: string, formIds?: string[], reprocess = false): Promise<{ queued: number }> {
    const project = await this.get(projectId)
    if (project.fields.length === 0) {
      throw new AppError('VALIDATION', 'Define at least one field in the questionnaire schema before extracting.')
    }
    await this.settings.requireActive('extraction')
    const wanted = formIds ? new Set(formIds) : null
    let queued = 0
    for (const form of await this.forms(projectId)) {
      if (wanted && !wanted.has(form.id)) continue
      if (!reprocess && form.status === 'processed') continue
      if (await this.queue.hasActiveJob(form.id)) continue
      await this.queue.enqueue({
        module: 'extraction',
        kind: 'extract-form',
        targetId: form.id,
        parentId: projectId,
        label: `${project.name} — ${form.originalFileName}`
      })
      queued++
    }
    return { queued }
  }

  operationFor(_kind: JobKind): AIOperation {
    return 'extraction'
  }

  async markTarget(_kind: JobKind, formId: string, state: TargetState, error?: string): Promise<void> {
    const [row] = await this.ctx.db.select().from(formDocuments).where(eq(formDocuments.id, formId))
    if (!row) return
    let status: FormStatus
    if (state === 'cancelled') {
      const existing = await this.ctx.db.select().from(extractionRecords).where(eq(extractionRecords.formDocumentId, formId))
      status = existing.length ? 'processed' : 'imported'
    } else status = state
    await this.ctx.db
      .update(formDocuments)
      .set({ status, error: state === 'failed' ? (error ?? null) : null })
      .where(eq(formDocuments.id, formId))
    this.changed(row.projectId)
  }

  /** The extraction pipeline for one form: load pages, prompt with the schema, call the provider, validate, store. */
  async run(job: ProcessingJob, ai: ActiveAI, context: JobContext): Promise<void> {
    const { signal } = context
    await context.stage('extracting')
    const form = await this.formRow(job.targetId)
    const project = await this.get(form.projectId)
    const pages = await this.ctx.db.select().from(formPages).where(eq(formPages.formId, form.id)).orderBy(asc(formPages.position))
    const images = []
    for (const page of pages) {
      images.push({ mime: 'image/jpeg', data: await prepareForAI(await this.ctx.store.read(page.storedPath), 0) })
    }
    const prompt = buildExtractionPrompt({
      projectName: project.name,
      fields: project.fields,
      pageCount: pages.length,
      customInstructions: project.customInstructions
    })
    const result = await this.ctx.providers
      .get(ai.provider)
      .generateStructuredOutput({ system: prompt.system, prompt: prompt.full, images, signal, onWait: context.waiting }, ai.config)
    await context.stage('validating')
    const parsed = parseExtractionOutput(project.fields, result.json)

    await this.ctx.store.writeNew(
      `${extractionDir(project.id)}/results/${form.id}-${now()}.json`,
      JSON.stringify({ model: result.model, response: result.json, discardedKeys: parsed.unexpectedKeys }, null, 2)
    )

    const [existing] = await this.ctx.db.select().from(extractionRecords).where(eq(extractionRecords.formDocumentId, form.id))
    const payload = { valuesJson: JSON.stringify(parsed.values), metaJson: JSON.stringify(parsed.meta), updatedAt: now() }
    if (existing) {
      await this.ctx.db.update(extractionRecords).set({ ...payload, source: 'ai' }).where(eq(extractionRecords.id, existing.id))
    } else {
      await this.ctx.db.insert(extractionRecords).values({
        id: newId(),
        projectId: project.id,
        formDocumentId: form.id,
        source: 'ai',
        createdAt: now(),
        ...payload
      })
    }
    await this.ctx.db.update(formDocuments).set({ status: 'processed', error: null }).where(eq(formDocuments.id, form.id))
    await this.touch(project.id)
    this.changed(project.id)
  }

  // ---------- Records ----------

  private toRecord(row: RecordRow, fields: SchemaField[]): ExtractionRecord {
    const values = parseJson<Record<string, FieldValue>>(row.valuesJson, {})
    const meta = parseJson<Record<string, FieldMeta>>(row.metaJson, {})
    return {
      id: row.id,
      projectId: row.projectId,
      formDocumentId: row.formDocumentId,
      source: row.source as ExtractionRecord['source'],
      values,
      meta,
      evaluation: evaluateRecord(fields, values, meta),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }
  }

  async records(projectId: string): Promise<ExtractionRecord[]> {
    const fields = await this.fields(projectId)
    const rows = await this.ctx.db
      .select()
      .from(extractionRecords)
      .where(eq(extractionRecords.projectId, projectId))
      .orderBy(asc(extractionRecords.createdAt))
    return rows.map((row) => this.toRecord(row, fields))
  }

  private async recordRow(recordId: string): Promise<RecordRow> {
    const [row] = await this.ctx.db.select().from(extractionRecords).where(eq(extractionRecords.id, recordId))
    if (!row) throw new AppError('NOT_FOUND', 'This record no longer exists.')
    return row
  }

  async addRecord(projectId: string): Promise<ExtractionRecord> {
    const fields = await this.fields(projectId)
    await this.projectRow(projectId)
    const id = newId()
    const values = Object.fromEntries(fields.map((field) => [field.key, null]))
    await this.ctx.db.insert(extractionRecords).values({
      id,
      projectId,
      formDocumentId: null,
      source: 'manual',
      valuesJson: JSON.stringify(values),
      metaJson: '{}',
      createdAt: now(),
      updatedAt: now()
    })
    await this.touch(projectId)
    this.changed(projectId)
    return this.toRecord(await this.recordRow(id), fields)
  }

  /** Applies manual corrections. Edited or confirmed fields are marked as reviewed by a human. */
  async updateRecord(input: {
    recordId: string
    values?: Record<string, FieldValue>
    markReviewed?: string[]
  }): Promise<ExtractionRecord> {
    const row = await this.recordRow(input.recordId)
    const fields = await this.fields(row.projectId)
    const values = parseJson<Record<string, FieldValue>>(row.valuesJson, {})
    const meta = parseJson<Record<string, FieldMeta>>(row.metaJson, {})
    const reviewed = new Set(input.markReviewed ?? [])
    for (const [key, raw] of Object.entries(input.values ?? {})) {
      const field = fields.find((item) => item.key === key)
      if (!field) continue
      values[key] = coerceValue(field, raw)
      reviewed.add(key)
    }
    for (const key of reviewed) meta[key] = { ...meta[key], reviewed: true }
    await this.ctx.db
      .update(extractionRecords)
      .set({ valuesJson: JSON.stringify(values), metaJson: JSON.stringify(meta), updatedAt: now() })
      .where(eq(extractionRecords.id, row.id))
    await this.touch(row.projectId)
    this.changed(row.projectId)
    return this.toRecord(await this.recordRow(row.id), fields)
  }

  async deleteRecord(recordId: string): Promise<void> {
    const row = await this.recordRow(recordId)
    await this.ctx.db.delete(extractionRecords).where(eq(extractionRecords.id, recordId))
    if (row.formDocumentId) {
      await this.ctx.db.update(formDocuments).set({ status: 'imported' }).where(eq(formDocuments.id, row.formDocumentId))
    }
    this.changed(row.projectId)
  }

  // ---------- Export ----------

  async export(projectId: string, format: 'csv' | 'xlsx'): Promise<ExportEntry> {
    const project = await this.get(projectId)
    if (project.fields.length === 0) throw new AppError('VALIDATION', 'This project has no fields to export.')
    const records = await this.records(projectId)
    const data = format === 'csv' ? buildCsv(project.fields, records) : await buildXlsx(project.name, project.fields, records)
    return this.exports.create({
      name: project.name,
      type: format,
      module: 'extraction',
      sourceId: projectId,
      sourceLabel: project.name,
      data
    })
  }
}
