/** Domain DTOs shared between the main process and the renderer. */

export type ProviderId = 'gemini' | 'openai'
export type ModuleId = 'notes' | 'extraction'

// ---------- Intelligent Notes ----------

/**
 * How far the AI may go beyond a literal transcription.
 * faithful: transcribe as written · clean: fix language and formatting · structure: organise into sections and lists ·
 * enhanced: improve the pedagogical structure, with every AI addition clearly labelled.
 */
export type ProcessingMode = 'faithful' | 'clean' | 'structure' | 'enhanced' | 'academic'

export type DocumentKind = 'general' | 'math_science' | 'lecture' | 'literature'

export interface NotesProcessingOptions {
  mode: ProcessingMode
  /** Guides the prompt (for example, extra care for formulas). */
  documentKind: DocumentKind
  /** Free-form instructions written by the user. */
  customInstructions: string
  /**
   * Keep annotations written outside the main text (margins, sides, between lines, sticky notes) out of the body,
   * and summarise them in a `:::margin` block at the end of each page.
   */
  marginNotes: boolean
  /** Redraw diagrams, charts and figures seen on the page as clean SVG drawings instead of only flagging them. */
  redrawDiagrams: boolean
}

export type PdfFont = 'Arial' | 'Times New Roman' | 'Calibri' | 'Georgia' | 'Cambria' | 'Segoe UI'
export type PdfPageSize = 'A4' | 'Letter'
export type DocumentTheme = 'academic' | 'minimal' | 'professional' | 'study'

export interface PdfSettings {
  title: string
  author: string
  pageNumbers: boolean
  coverPage: boolean
  font: PdfFont
  fontSize: number
  /** Page margin in millimetres. */
  marginMm: number
  pageSize: PdfPageSize
  orientation: 'portrait' | 'landscape'
  theme: DocumentTheme
  /** Running header text; empty means the document title. */
  headerText: string
  showHeader: boolean
  /** Number displayed equations ((1), (2), …). */
  numberEquations: boolean
  /** Table of contents (chapters and sections) after the cover. */
  tableOfContents: boolean
}

export type ExportFormat = 'pdf' | 'docx'

// ---------- Document intelligence ----------

/** What the AI understood about one page, before any transcription. Cached per image. */
export interface PageAnalysis {
  /** Page number written on the page, when one is visible. */
  detectedPageNumber: number | null
  topic: string
  headings: string[]
  /** First and last words on the page, used to check continuity between pages. */
  firstWords: string
  lastWords: string
  startsMidSentence: boolean
  endsMidSentence: boolean
  contentKinds: ('text' | 'math' | 'table' | 'diagram' | 'list' | 'example' | 'definition' | 'proof' | 'code')[]
  /** Equations, numbered items or references the page relies on from earlier pages. */
  referencesEarlier: string[]
  summary: string
  /** Hash of the image and rotation the analysis was made from. */
  sourceHash: string
  model: string
  analyzedAt: number
}

export type Confidence = 'high' | 'medium' | 'low'

export interface OrderProposalEntry {
  pageId: string
  /** 0-based position proposed by the analysis. */
  position: number
  confidence: Confidence
  reason: string
}

export type GapStatus = 'open' | 'ignored' | 'confirmed' | 'resolved'

export interface GapSuggestion {
  content: string
  rationale: string
  confidence: Confidence
  model: string
  createdAt: number
}

export interface GapAlert {
  id: string
  documentId: string
  /** Page before the suspected gap (null when the gap is before the first page). */
  afterPageId: string | null
  /** Page after the suspected gap (null when the gap is after the last page). */
  beforePageId: string | null
  severity: 'possible' | 'likely'
  /** What looks incomplete. */
  description: string
  /** Why the system suspects a gap. */
  evidence: string
  suspectedTopic: string | null
  status: GapStatus
  /** AI-written reconstruction, clearly labelled, never merged without user confirmation. */
  suggestion: GapSuggestion | null
  createdAt: number
}

export interface DocumentAnalysis {
  id: string
  documentId: string
  subject: string
  outline: string[]
  proposal: OrderProposalEntry[]
  overallConfidence: Confidence
  notes: string
  /** Hash of the page analyses the proposal was made from; stale when pages changed since. */
  inputHash: string
  stale: boolean
  model: string
  createdAt: number
}

export interface ContentCheck {
  kind: 'replacement_char' | 'control_char' | 'invalid_math' | 'invalid_diagram' | 'review_marker' | 'ai_suggestion' | 'empty_page'
  pageId: string | null
  message: string
  /** Snippet of the affected text when available. */
  snippet: string | null
}

export interface NotesDocument {
  id: string
  title: string
  description: string
  language: string
  options: NotesProcessingOptions
  pdfSettings: PdfSettings
  createdAt: number
  updatedAt: number
  pageCount: number
  processedPageCount: number
  versionCount: number
}

export type PageStatus = 'imported' | 'queued' | 'processing' | 'processed' | 'failed'

export interface DocumentPage {
  id: string
  documentId: string
  position: number
  originalFileName: string
  mime: string
  size: number
  width: number
  height: number
  /** Clockwise rotation applied on display and before AI processing: 0, 90, 180 or 270. */
  rotation: number
  /** Locked pages keep their position when a proposed order is applied. */
  positionLocked: boolean
  analysis: PageAnalysis | null
  status: PageStatus
  /** Current (possibly user-edited) Markdown content. */
  content: string | null
  /** Content exactly as returned by the AI, kept for reference. */
  extractedContent: string | null
  error: string | null
  /** Id of an earlier page that looks identical or very similar. */
  duplicateOfPageId: string | null
  duplicateKind: 'exact' | 'similar' | null
  /** When the page was rendered from a PDF: the 1-based page number in that PDF. */
  sourcePageNumber: number | null
  createdAt: number
  updatedAt: number
}

export interface DocumentVersion {
  id: string
  documentId: string
  versionNumber: number
  format: ExportFormat
  pageCount: number
  settings: PdfSettings
  options: NotesProcessingOptions
  size: number
  createdAt: number
}

// ---------- Intelligent Data Extraction ----------

export type FieldType =
  | 'text'
  | 'long_text'
  | 'number'
  | 'date'
  | 'boolean'
  | 'checkbox'
  | 'single_choice'
  | 'multiple_choice'

export interface SchemaField {
  id: string
  /** Stable identifier used as JSON key and export column name. */
  key: string
  label: string
  type: FieldType
  required: boolean
  description: string
  options: string[]
}

export type FieldValue = string | number | boolean | string[] | null

export type FieldStatus = 'valid' | 'needs_review' | 'missing' | 'invalid'

export interface FieldMeta {
  /** The AI flagged this value as uncertain. */
  uncertain?: boolean
  /** Indicative confidence between 0 and 1 as reported by the model. Not a probability. */
  confidence?: number
  note?: string
  /** The user has edited or confirmed this value. */
  reviewed?: boolean
}

export interface FieldEvaluation {
  status: FieldStatus
  message: string | null
}

export interface ExtractionProject {
  id: string
  name: string
  description: string
  customInstructions: string
  fields: SchemaField[]
  createdAt: number
  updatedAt: number
  formCount: number
  recordCount: number
}

export type FormStatus = 'imported' | 'queued' | 'processing' | 'processed' | 'failed'

export interface FormPage {
  id: string
  formId: string
  position: number
  width: number
  height: number
}

export interface FormDocument {
  id: string
  projectId: string
  originalFileName: string
  size: number
  status: FormStatus
  error: string | null
  duplicateOfFormId: string | null
  pages: FormPage[]
  createdAt: number
}

export interface ExtractionRecord {
  id: string
  projectId: string
  formDocumentId: string | null
  source: 'ai' | 'manual'
  values: Record<string, FieldValue>
  meta: Record<string, FieldMeta>
  /** Deterministic validation result per field key, computed from the current schema. */
  evaluation: Record<string, FieldEvaluation>
  createdAt: number
  updatedAt: number
}

export interface ChoiceDistribution {
  fieldKey: string
  label: string
  counts: { option: string; count: number }[]
  answered: number
}

export interface NumericSummary {
  fieldKey: string
  label: string
  count: number
  mean: number
  min: number
  max: number
}

export interface ProjectAnalytics {
  recordCount: number
  completion: { fieldKey: string; label: string; filled: number; total: number }[]
  distributions: ChoiceDistribution[]
  numeric: NumericSummary[]
  statusCounts: Record<FieldStatus, number>
}

// ---------- Processing queue ----------

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled'

export type JobKind = 'analyze-page' | 'analyze-document' | 'extract-page' | 'suggest-gap' | 'generate-document' | 'transform-document' | 'extract-form'

/** Pipeline step a running job is in; shown as step-based progress, never a fake percentage. */
export type JobStage =
  | 'queued'
  | 'preparing'
  | 'analyzing_page'
  | 'reconstructing_order'
  | 'detecting_gaps'
  | 'extracting'
  | 'structuring'
  | 'validating'
  /** Whole-document transformation: reading and reconstructing the pages in order, then verifying exercises. */
  | 'reading'
  | 'verifying'
  | 'rendering'
  /** Paused by the provider's rate limit or a transient error; resumes on its own. */
  | 'waiting_quota'
  | 'completed'
  | 'failed'

export interface ProcessingJob {
  id: string
  module: ModuleId
  kind: JobKind
  /** Page id (notes), gap id, form document id (extraction) or document id (document analysis). */
  targetId: string
  /** Notes document id or extraction project id. */
  parentId: string
  label: string
  status: JobStatus
  stage: JobStage
  progress: number
  errorCode: string | null
  errorMessage: string | null
  provider: string | null
  model: string | null
  createdAt: number
  startedAt: number | null
  endedAt: number | null
}

// ---------- AI configuration ----------

export type ModelTier = 'basic' | 'standard' | 'advanced' | 'best_free'
export type ModelStatus = 'stable' | 'preview' | 'deprecated' | 'legacy'

/** One entry of the verified free-model registry. */
export interface FreeModelEntry {
  provider: ProviderId
  id: string
  label: string
  free: true
  tier: ModelTier
  status: ModelStatus
  vision: boolean
  imageInput: boolean
  pdfInput: boolean
  structuredOutput: boolean
  contextTokens: number | null
  outputTokens: number | null
  operations: ('notes' | 'extraction' | 'analysis')[]
  /** Human-readable limitation or caveat shown in the selector. */
  limitations: string
  /** Official pages the free status was verified against. */
  sources: string[]
  verifiedAt: string
}

export interface AIModelInfo {
  id: string
  label: string
  /** Present when the model is in the verified free registry. */
  registry?: FreeModelEntry
  /** Discovered from the provider but not verified as free. */
  unverified?: boolean
}

export interface ProviderConfigView {
  provider: ProviderId
  hasKey: boolean
  /** Last four characters only; the full key never leaves the main process. */
  keyHint: string | null
  model: string | null
  lastTestOk: boolean | null
  lastTestMessage: string | null
  lastTestedAt: number | null
}

export interface AISettingsView {
  activeProvider: ProviderId | null
  providers: ProviderConfigView[]
  /** When on, only models in the verified free registry may be used; the AI layer enforces it. */
  freeMode: boolean
  /** When on, the best verified free model of the active provider is used for each task. */
  autoSelectModel: boolean
  /** Free Mode only: continue with the next verified free model when one has used its daily quota. */
  quotaFallback: boolean
  /** Models whose daily quota is used up in this session, and until when (epoch ms). */
  exhaustedModels: { model: string; until: number }[]
  /** False when OS-level encryption is unavailable; keys are then kept in memory only. */
  secureStorageAvailable: boolean
}

export interface ConnectionTestResult {
  ok: boolean
  message: string
  models: AIModelInfo[]
}

// ---------- Exports, settings, dashboard ----------

export type ExportType = 'csv' | 'xlsx' | 'pdf' | 'docx'

export interface ExportEntry {
  id: string
  name: string
  type: ExportType
  module: ModuleId
  sourceId: string
  sourceLabel: string
  path: string
  size: number
  exists: boolean
  createdAt: number
}

export type ThemeSetting = 'light' | 'dark' | 'system'

export interface GeneralSettings {
  theme: ThemeSetting
  defaultLanguage: string
  defaultExportFormat: 'csv' | 'xlsx'
  defaultPdf: Pick<PdfSettings, 'font' | 'fontSize' | 'marginMm' | 'pageSize' | 'pageNumbers' | 'theme'>
}

export interface StorageInfo {
  root: string
  databasePath: string
  usageBytes: number
  fileCount: number
}

export interface AppInfo {
  name: string
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
}

export interface DashboardData {
  stats: {
    documents: number
    pagesProcessed: number
    extractionProjects: number
    formsProcessed: number
    records: number
    pdfVersions: number
  }
  recent: {
    id: string
    module: ModuleId
    title: string
    subtitle: string
    updatedAt: number
  }[]
  recentJobs: ProcessingJob[]
  activeJobs: number
  aiConfigured: boolean
}

/** Bytes of a file chosen or dropped in the renderer, sent to the main process for validation and storage. */
export interface IncomingFile {
  name: string
  data: Uint8Array
  /** 1-based page number when the image was rendered from a PDF. */
  sourcePageNumber?: number
}

export interface ImportOutcome {
  imported: number
  rejected: { name: string; reason: string }[]
  duplicates: number
}

export interface PipelineStatus {
  documentId: string
  pageCount: number
  analyzedPages: number
  extractedPages: number
  hasDocumentAnalysis: boolean
  analysisStale: boolean
  openGaps: number
  activeJobs: { id: string; kind: JobKind; targetId: string; stage: JobStage; progress: number; label: string }[]
  /** One-shot conversion (scanned PDF → finished PDF) running or finished in this session, if any. */
  conversion: ConversionStatus | null
}

/**
 * A prompt as the user may see it. `system` (the internal instructions) is null unless developer access is
 * unlocked in this session: it is never sent to the renderer otherwise.
 */
export interface PromptView {
  system: string | null
  operations: { name: string; instruction: string }[]
  user: string
  outputFormat: string
  /** The text sent to the provider alongside the image(s), system instructions excluded. */
  full: string
}

export type PromptStageId = 'page' | 'document' | 'extraction'

/** Developer access: only available in builds that embed a passphrase hash, and unlocked per session. */
export interface DeveloperStatus {
  available: boolean
  unlocked: boolean
}

export interface SystemPromptEntry {
  id: string
  name: string
  description: string
  text: string
}

/**
 * State of a whole-document transformation, read from its job (the backend is the source of truth, so it survives
 * navigation and restarts). One job per transformation: reading, verification, structuring and the final PDF.
 */
export interface ConversionStatus {
  jobId: string
  /** 'interrupted': the app closed while it ran; it can be resumed without repeating finished work. */
  state: 'running' | 'done' | 'failed' | 'interrupted'
  /** Current backend stage of the job. */
  stage: JobStage
  /** Overall progress, 0 to 1, monotonic; 1 only once the PDF is generated, validated and stored. */
  progress: number
  startedAt: number
  /** The validated PDF version produced, when the state is 'done'. */
  versionId: string | null
  error: string | null
}

export type AppEvent =
  | { type: 'job'; job: ProcessingJob }
  | { type: 'invalidate'; scope: ModuleId | 'exports' | 'settings'; id?: string }
