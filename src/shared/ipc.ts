import { z } from 'zod'
import type {
  AISettingsView,
  AIModelInfo,
  AppInfo,
  ConnectionTestResult,
  ContentCheck,
  DashboardData,
  DeveloperStatus,
  DocumentAnalysis,
  DocumentPage,
  DocumentVersion,
  ExportEntry,
  FreeModelEntry,
  GapAlert,
  PipelineStatus,
  ExtractionProject,
  ExtractionRecord,
  FormDocument,
  GeneralSettings,
  NotesDocument,
  ProcessingJob,
  PromptView,
  StorageInfo,
  SystemPromptEntry
} from './types'

/**
 * The complete, closed list of operations the renderer may ask the main process to perform.
 * Every channel has a zod schema; the main process rejects any payload that does not match.
 */

const id = z.string().min(1).max(64)
const none = z.undefined()

const incomingFile = z.object({
  name: z.string().min(1).max(260),
  data: z.custom<Uint8Array>((value) => value instanceof Uint8Array, 'Expected binary file data.'),
  sourcePageNumber: z.number().int().positive().optional()
})

const notesOptions = z.object({
  mode: z.enum(['faithful', 'clean', 'structure', 'enhanced', 'academic']),
  documentKind: z.enum(['general', 'math_science', 'lecture', 'literature']),
  customInstructions: z.string().max(4000),
  marginNotes: z.boolean(),
  redrawDiagrams: z.boolean()
})

const pdfSettings = z.object({
  title: z.string().max(200),
  author: z.string().max(120),
  pageNumbers: z.boolean(),
  coverPage: z.boolean(),
  font: z.enum(['Arial', 'Times New Roman', 'Calibri', 'Georgia', 'Cambria', 'Segoe UI']),
  fontSize: z.number().min(8).max(18),
  marginMm: z.number().min(10).max(40),
  pageSize: z.enum(['A4', 'Letter']),
  orientation: z.enum(['portrait', 'landscape']),
  theme: z.enum(['academic', 'minimal', 'professional', 'study']),
  headerText: z.string().max(120),
  showHeader: z.boolean(),
  numberEquations: z.boolean(),
  tableOfContents: z.boolean()
})

const exportFormat = z.enum(['pdf', 'docx'])

const fieldType = z.enum([
  'text',
  'long_text',
  'number',
  'date',
  'boolean',
  'checkbox',
  'single_choice',
  'multiple_choice'
])

const schemaField = z.object({
  id,
  key: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z][a-z0-9_]*$/, 'Identifiers use lowercase letters, digits and underscores.'),
  label: z.string().min(1).max(200),
  type: fieldType,
  required: z.boolean(),
  description: z.string().max(500),
  options: z.array(z.string().min(1).max(200)).max(60)
})

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])
const provider = z.enum(['gemini', 'openai'])

const generalSettings = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  defaultLanguage: z.string().max(10),
  defaultExportFormat: z.enum(['csv', 'xlsx']),
  defaultPdf: z.object({
    font: pdfSettings.shape.font,
    fontSize: pdfSettings.shape.fontSize,
    marginMm: pdfSettings.shape.marginMm,
    pageSize: pdfSettings.shape.pageSize,
    pageNumbers: z.boolean(),
    theme: pdfSettings.shape.theme
  })
})

interface Channel<I extends z.ZodType, O> {
  input: I
  /** Phantom marker carrying the output type. */
  _output?: O
}

const channel =
  <O>() =>
  <I extends z.ZodType>(input: I): Channel<I, O> => ({ input })

export interface PageImportResult {
  page: DocumentPage | null
  rejectedReason: string | null
}

export interface FormImportResult {
  form: FormDocument | null
  rejectedReason: string | null
}

export const ipcContract = {
  'app.info': channel<AppInfo>()(none),
  'dashboard.get': channel<DashboardData>()(none),

  'notes.list': channel<NotesDocument[]>()(none),
  'notes.get': channel<NotesDocument>()(z.object({ id })),
  'notes.create': channel<NotesDocument>()(
    z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(1000),
      language: z.string().max(10)
    })
  ),
  'notes.update': channel<NotesDocument>()(
    z.object({
      id,
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(1000).optional(),
      language: z.string().max(10).optional(),
      options: notesOptions.optional(),
      pdfSettings: pdfSettings.optional()
    })
  ),
  'notes.delete': channel<void>()(z.object({ id })),
  'notes.pages': channel<DocumentPage[]>()(z.object({ documentId: id })),
  'notes.importPage': channel<PageImportResult>()(
    z.object({ documentId: id, file: incomingFile, insertAt: z.number().int().min(0).optional() })
  ),
  'notes.keepOriginal': channel<void>()(z.object({ documentId: id, file: incomingFile })),
  'notes.reorderPages': channel<void>()(z.object({ documentId: id, pageIds: z.array(id).max(2000) })),
  'notes.rotatePage': channel<DocumentPage>()(
    z.object({ pageId: id, rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]) })
  ),
  'notes.deletePage': channel<void>()(z.object({ pageId: id })),
  'notes.replacePage': channel<PageImportResult>()(z.object({ pageId: id, file: incomingFile })),
  'notes.updatePageContent': channel<DocumentPage>()(z.object({ pageId: id, content: z.string().max(500_000) })),
  'notes.resetPageContent': channel<DocumentPage>()(z.object({ pageId: id })),
  /** Extraction of page content. Pages are analysed first when they have not been. */
  'notes.process': channel<{ queued: number }>()(
    z.object({ documentId: id, pageIds: z.array(id).max(2000).optional(), reprocess: z.boolean().optional() })
  ),
  /** Analyses pages that changed, then runs the document analysis (order + gaps). */
  'notes.analyze': channel<{ queued: number }>()(z.object({ documentId: id, force: z.boolean().optional() })),
  'notes.analysis': channel<DocumentAnalysis | null>()(z.object({ documentId: id })),
  'notes.pipelineStatus': channel<PipelineStatus>()(z.object({ documentId: id })),
  /** Applies the proposed order, keeping locked pages where they are. */
  'notes.applyProposedOrder': channel<void>()(z.object({ documentId: id })),
  'notes.setPageLock': channel<DocumentPage>()(z.object({ pageId: id, locked: z.boolean() })),
  'notes.gaps': channel<GapAlert[]>()(z.object({ documentId: id })),
  'notes.updateGap': channel<GapAlert>()(z.object({ gapId: id, status: z.enum(['open', 'ignored', 'confirmed', 'resolved']) })),
  'notes.suggestGap': channel<void>()(z.object({ gapId: id })),
  /** Appends the labelled AI suggestion to the page before the gap. Only after explicit user confirmation. */
  'notes.insertGapSuggestion': channel<DocumentPage>()(z.object({ gapId: id })),
  /**
   * One-shot conversion: transcribes every page not yet processed, in the current (import) order, then renders
   * the whole document as a single PDF version. Calling it again resumes after a failure.
   */
  'notes.convert': channel<{ queued: number }>()(z.object({ documentId: id })),
  'notes.contentChecks': channel<ContentCheck[]>()(z.object({ documentId: id })),
  'notes.previewPdf': channel<Uint8Array>()(z.object({ documentId: id })),
  'notes.generateDocument': channel<DocumentVersion>()(z.object({ documentId: id, format: exportFormat })),
  'notes.versions': channel<DocumentVersion[]>()(z.object({ documentId: id })),
  'notes.readVersionFile': channel<Uint8Array>()(z.object({ versionId: id })),
  'notes.openVersion': channel<void>()(z.object({ versionId: id })),
  'notes.exportVersion': channel<ExportEntry | null>()(z.object({ versionId: id, chooseLocation: z.boolean() })),

  'extraction.list': channel<ExtractionProject[]>()(none),
  'extraction.get': channel<ExtractionProject>()(z.object({ id })),
  'extraction.create': channel<ExtractionProject>()(
    z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(1000) })
  ),
  'extraction.update': channel<ExtractionProject>()(
    z.object({
      id,
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(1000).optional(),
      customInstructions: z.string().max(4000).optional(),
      fields: z.array(schemaField).max(300).optional()
    })
  ),
  'extraction.delete': channel<void>()(z.object({ id })),
  'extraction.forms': channel<FormDocument[]>()(z.object({ projectId: id })),
  'extraction.importForm': channel<FormImportResult>()(
    z.object({
      projectId: id,
      name: z.string().min(1).max(260),
      pages: z.array(incomingFile).min(1).max(60),
      original: incomingFile.optional()
    })
  ),
  'extraction.deleteForm': channel<void>()(z.object({ formId: id })),
  'extraction.process': channel<{ queued: number }>()(
    z.object({ projectId: id, formIds: z.array(id).max(5000).optional(), reprocess: z.boolean().optional() })
  ),
  'extraction.records': channel<ExtractionRecord[]>()(z.object({ projectId: id })),
  'extraction.addRecord': channel<ExtractionRecord>()(z.object({ projectId: id })),
  'extraction.updateRecord': channel<ExtractionRecord>()(
    z.object({
      recordId: id,
      values: z.record(z.string(), fieldValue).optional(),
      markReviewed: z.array(z.string()).optional()
    })
  ),
  'extraction.deleteRecord': channel<void>()(z.object({ recordId: id })),
  'extraction.export': channel<ExportEntry>()(z.object({ projectId: id, format: z.enum(['csv', 'xlsx']) })),

  /**
   * Prompt previews, built by the main process exactly as they are sent. The system instructions are included
   * only while developer access is unlocked. `options` previews a draft of the processing options.
   */
  'prompts.notes': channel<PromptView>()(
    z.object({ documentId: id, stage: z.enum(['page', 'document', 'extraction']), pageId: id.optional(), options: notesOptions.optional() })
  ),
  'prompts.extraction': channel<PromptView>()(
    z.object({
      projectName: z.string().max(200),
      customInstructions: z.string().max(4000),
      // A draft schema may be incomplete while the user edits it, so the preview accepts loose fields.
      fields: z
        .array(
          z.object({
            key: z.string().max(60),
            label: z.string().max(200),
            type: fieldType,
            required: z.boolean(),
            description: z.string().max(500),
            options: z.array(z.string().max(200)).max(60)
          })
        )
        .max(300)
    })
  ),

  'developer.status': channel<DeveloperStatus>()(none),
  'developer.unlock': channel<DeveloperStatus>()(z.object({ passphrase: z.string().min(1).max(200) })),
  'developer.lock': channel<DeveloperStatus>()(none),
  /** Every internal system prompt. Refused unless developer access is unlocked. */
  'developer.systemPrompts': channel<SystemPromptEntry[]>()(none),

  'jobs.list': channel<ProcessingJob[]>()(z.object({ limit: z.number().int().min(1).max(1000).optional() })),
  'jobs.cancel': channel<void>()(z.object({ jobId: id })),
  'jobs.retry': channel<void>()(z.object({ jobId: id })),
  'jobs.clearFinished': channel<void>()(none),
  /** Retries every failed or cancelled task of one document or project (latest attempt per target). */
  'jobs.retryFailed': channel<{ queued: number }>()(z.object({ parentId: id })),

  'ai.getSettings': channel<AISettingsView>()(none),
  'ai.saveKey': channel<AISettingsView>()(z.object({ provider, apiKey: z.string().trim().min(8).max(400) })),
  'ai.removeKey': channel<AISettingsView>()(z.object({ provider })),
  'ai.setModel': channel<AISettingsView>()(z.object({ provider, model: z.string().trim().min(1).max(120) })),
  'ai.setActive': channel<AISettingsView>()(z.object({ provider })),
  'ai.test': channel<ConnectionTestResult>()(z.object({ provider })),
  /** Models usable right now: the verified free registry (optionally intersected with discovery), plus unverified ones when Free Mode is off. */
  'ai.models': channel<AIModelInfo[]>()(z.object({ provider })),
  'ai.registry': channel<FreeModelEntry[]>()(z.object({ provider })),
  'ai.setFreeMode': channel<AISettingsView>()(z.object({ enabled: z.boolean() })),
  'ai.setAutoSelect': channel<AISettingsView>()(z.object({ enabled: z.boolean() })),
  'ai.setQuotaFallback': channel<AISettingsView>()(z.object({ enabled: z.boolean() })),

  'settings.getGeneral': channel<GeneralSettings>()(none),
  'settings.setGeneral': channel<GeneralSettings>()(generalSettings),
  'storage.info': channel<StorageInfo>()(none),
  'storage.open': channel<void>()(none),
  'storage.change': channel<{ changed: boolean }>()(none),

  'exports.list': channel<ExportEntry[]>()(none),
  'exports.open': channel<void>()(z.object({ id })),
  'exports.reveal': channel<void>()(z.object({ id })),
  'exports.delete': channel<void>()(z.object({ id })),
  'exports.again': channel<ExportEntry>()(z.object({ id }))
} as const

export type IpcContract = typeof ipcContract
export type ChannelName = keyof IpcContract
export type ChannelInput<K extends ChannelName> = z.infer<IpcContract[K]['input']>
export type ChannelOutput<K extends ChannelName> = IpcContract[K] extends Channel<z.ZodType, infer O> ? O : never

export const CHANNEL_NAMES = Object.keys(ipcContract) as ChannelName[]
export const IPC_INVOKE_PREFIX = 'scantra:'
export const IPC_EVENT_CHANNEL = 'scantra:event'

/** URL scheme used by the renderer to display stored images. Resolved by id, never by file path. */
export const MEDIA_SCHEME = 'scantra-media'
export const mediaUrl = (kind: 'page' | 'page-thumb' | 'form-page' | 'form-thumb', entityId: string, version = 0) =>
  `${MEDIA_SCHEME}://${kind}/${encodeURIComponent(entityId)}?v=${version}`
