import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const timestamps = {
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
}

// ---------- Intelligent Notes ----------

export const notesDocuments = sqliteTable(
  'notes_documents',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    language: text('language').notNull().default('auto'),
    optionsJson: text('options_json').notNull(),
    pdfSettingsJson: text('pdf_settings_json').notNull(),
    ...timestamps
  },
  (table) => [index('notes_documents_updated_idx').on(table.updatedAt)]
)

export const documentPages = sqliteTable(
  'document_pages',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => notesDocuments.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    originalFileName: text('original_file_name').notNull(),
    /** Paths are relative to the storage root. */
    storedPath: text('stored_path').notNull(),
    thumbPath: text('thumb_path').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    rotation: integer('rotation').notNull().default(0),
    positionLocked: integer('position_locked', { mode: 'boolean' }).notNull().default(false),
    /** Cached per-page analysis (JSON of PageAnalysis), keyed by the image hash inside it. */
    analysisJson: text('analysis_json'),
    sha256: text('sha256').notNull(),
    phash: text('phash').notNull(),
    status: text('status').notNull().default('imported'),
    content: text('content'),
    extractedContent: text('extracted_content'),
    error: text('error'),
    duplicateOfPageId: text('duplicate_of_page_id'),
    duplicateKind: text('duplicate_kind'),
    sourcePageNumber: integer('source_page_number'),
    ...timestamps
  },
  (table) => [index('document_pages_document_idx').on(table.documentId, table.position)]
)

export const documentVersions = sqliteTable(
  'document_versions',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => notesDocuments.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    format: text('format').notNull().default('pdf'),
    pageCount: integer('page_count').notNull(),
    settingsJson: text('settings_json').notNull(),
    optionsJson: text('options_json').notNull(),
    /** Path of the generated file (PDF or DOCX). The column name predates Word export. */
    pdfPath: text('pdf_path').notNull(),
    contentPath: text('content_path').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at').notNull()
  },
  (table) => [uniqueIndex('document_versions_number_idx').on(table.documentId, table.versionNumber)]
)

export const documentAnalyses = sqliteTable(
  'document_analyses',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => notesDocuments.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull().default(''),
    outlineJson: text('outline_json').notNull().default('[]'),
    proposalJson: text('proposal_json').notNull().default('[]'),
    overallConfidence: text('overall_confidence').notNull().default('low'),
    notes: text('notes').notNull().default(''),
    inputHash: text('input_hash').notNull(),
    model: text('model').notNull().default(''),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('document_analyses_document_idx').on(table.documentId, table.createdAt)]
)

export const documentGaps = sqliteTable(
  'document_gaps',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => notesDocuments.id, { onDelete: 'cascade' }),
    afterPageId: text('after_page_id'),
    beforePageId: text('before_page_id'),
    severity: text('severity').notNull().default('possible'),
    description: text('description').notNull(),
    evidence: text('evidence').notNull().default(''),
    suspectedTopic: text('suspected_topic'),
    status: text('status').notNull().default('open'),
    suggestionJson: text('suggestion_json'),
    /** Hash of the analysis run that produced the gap, so re-analysis replaces open gaps but keeps user decisions. */
    inputHash: text('input_hash').notNull(),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('document_gaps_document_idx').on(table.documentId, table.createdAt)]
)

// ---------- Intelligent Data Extraction ----------

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    customInstructions: text('custom_instructions').notNull().default(''),
    ...timestamps
  },
  (table) => [index('projects_updated_idx').on(table.updatedAt)]
)

export const questionnaireFields = sqliteTable(
  'questionnaire_fields',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull(),
    required: integer('required', { mode: 'boolean' }).notNull().default(false),
    description: text('description').notNull().default(''),
    optionsJson: text('options_json').notNull().default('[]')
  },
  (table) => [uniqueIndex('questionnaire_fields_key_idx').on(table.projectId, table.key)]
)

export const formDocuments = sqliteTable(
  'form_documents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    originalFileName: text('original_file_name').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    status: text('status').notNull().default('imported'),
    error: text('error'),
    duplicateOfFormId: text('duplicate_of_form_id'),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('form_documents_project_idx').on(table.projectId, table.createdAt)]
)

export const formPages = sqliteTable(
  'form_pages',
  {
    id: text('id').primaryKey(),
    formId: text('form_id')
      .notNull()
      .references(() => formDocuments.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    storedPath: text('stored_path').notNull(),
    thumbPath: text('thumb_path').notNull(),
    mime: text('mime').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull()
  },
  (table) => [index('form_pages_form_idx').on(table.formId, table.position)]
)

export const extractionRecords = sqliteTable(
  'extraction_records',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    formDocumentId: text('form_document_id').references(() => formDocuments.id, { onDelete: 'set null' }),
    source: text('source').notNull(),
    valuesJson: text('values_json').notNull(),
    metaJson: text('meta_json').notNull().default('{}'),
    ...timestamps
  },
  (table) => [
    index('extraction_records_project_idx').on(table.projectId, table.createdAt),
    index('extraction_records_form_idx').on(table.formDocumentId)
  ]
)

// ---------- Processing, configuration, exports ----------

export const processingJobs = sqliteTable(
  'processing_jobs',
  {
    id: text('id').primaryKey(),
    module: text('module').notNull(),
    kind: text('kind').notNull().default('extract-page'),
    targetId: text('target_id').notNull(),
    parentId: text('parent_id').notNull(),
    label: text('label').notNull(),
    status: text('status').notNull(),
    stage: text('stage').notNull().default('queued'),
    progress: real('progress').notNull().default(0),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    provider: text('provider'),
    model: text('model'),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at')
  },
  (table) => [
    index('processing_jobs_created_idx').on(table.createdAt),
    index('processing_jobs_status_idx').on(table.status)
  ]
)

export const aiProviderSettings = sqliteTable('ai_provider_settings', {
  provider: text('provider').primaryKey(),
  /** API key encrypted with the operating system's credential protection, base64 encoded. */
  encryptedKey: text('encrypted_key'),
  keyHint: text('key_hint'),
  model: text('model'),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(false),
  lastTestOk: integer('last_test_ok', { mode: 'boolean' }),
  lastTestMessage: text('last_test_message'),
  lastTestedAt: integer('last_tested_at'),
  updatedAt: integer('updated_at').notNull()
})

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: integer('updated_at').notNull()
})

export const exportsTable = sqliteTable(
  'exports',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    module: text('module').notNull(),
    sourceId: text('source_id').notNull(),
    sourceLabel: text('source_label').notNull(),
    /** Absolute path: exports may be saved outside the storage root. */
    path: text('path').notNull(),
    size: integer('size').notNull(),
    createdAt: integer('created_at').notNull()
  },
  (table) => [index('exports_created_idx').on(table.createdAt)]
)
