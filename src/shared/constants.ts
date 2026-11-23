import type { DocumentKind, DocumentTheme, GeneralSettings, NotesProcessingOptions, PdfSettings, FieldType, ProcessingMode } from './types'

export const APP_NAME = 'Scantra AI'

export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_PDF_PAGES = 300

export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf']

export const LANGUAGES = [
  { code: 'auto', label: 'Detect automatically' },
  { code: 'fr', label: 'French' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ar', label: 'Arabic' }
]

export const PDF_FONTS = ['Cambria', 'Georgia', 'Times New Roman', 'Calibri', 'Segoe UI', 'Arial'] as const

export const PROCESSING_MODES: { mode: ProcessingMode; title: string; description: string }[] = [
  {
    mode: 'faithful',
    title: 'Faithful transcription',
    description: 'Transcribe exactly what is written, keeping the original wording, order and layout.'
  },
  {
    mode: 'clean',
    title: 'Clean & format',
    description: 'Correct spelling, grammar and punctuation and tidy the formatting without changing the substance.'
  },
  {
    mode: 'structure',
    title: 'Structure & organise',
    description: 'Organise the content into clear headings, sections, lists, definitions and examples.'
  },
  {
    mode: 'enhanced',
    title: 'Enhanced learning notes',
    description: 'Improve the pedagogical flow and readability. Any added explanation is clearly labelled as AI-written.'
  }
]

export const DOCUMENT_KINDS: { kind: DocumentKind; label: string }[] = [
  { kind: 'general', label: 'General notes' },
  { kind: 'math_science', label: 'Mathematics / science' },
  { kind: 'lecture', label: 'Lecture / course' },
  { kind: 'literature', label: 'Literature / humanities' }
]

export const DOCUMENT_THEMES: { theme: DocumentTheme; label: string; description: string }[] = [
  { theme: 'academic', label: 'Academic', description: 'Serif typography, justified text, boxed theorems and definitions.' },
  { theme: 'minimal', label: 'Minimal', description: 'Clean sans-serif layout, generous spacing, no decoration.' },
  { theme: 'professional', label: 'Professional', description: 'Report style with a header band and compact spacing.' },
  { theme: 'study', label: 'Study notes', description: 'Highlighted definitions and examples for revision.' }
]

export const DEFAULT_NOTES_OPTIONS: NotesProcessingOptions = {
  mode: 'structure',
  documentKind: 'general',
  customInstructions: '',
  marginNotes: true,
  redrawDiagrams: true
}

export const DEFAULT_PDF_SETTINGS: PdfSettings = {
  title: '',
  author: '',
  pageNumbers: true,
  coverPage: false,
  font: 'Cambria',
  fontSize: 11,
  marginMm: 22,
  pageSize: 'A4',
  orientation: 'portrait',
  theme: 'academic',
  headerText: '',
  showHeader: true,
  numberEquations: false
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  theme: 'system',
  defaultLanguage: 'auto',
  defaultExportFormat: 'xlsx',
  defaultPdf: { font: 'Cambria', fontSize: 11, marginMm: 22, pageSize: 'A4', pageNumbers: true, theme: 'academic' }
}

/** Block types the AI may use for semantic content (rendered as callouts). */
export const CALLOUT_KINDS = ['definition', 'theorem', 'example', 'proof', 'note', 'warning', 'margin', 'ai-suggestion'] as const
export type CalloutKind = (typeof CALLOUT_KINDS)[number]

/** Default title of the end-of-page summary of margin annotations, when the AI gives none. */
export const MARGIN_NOTES_LABEL = 'Margin notes'

export const AI_SUGGESTION_LABEL = 'AI Suggested Reconstruction — NOT PRESENT IN ORIGINAL SOURCE'

export const FIELD_TYPES: { type: FieldType; label: string; hasOptions: boolean }[] = [
  { type: 'text', label: 'Text', hasOptions: false },
  { type: 'long_text', label: 'Long text', hasOptions: false },
  { type: 'number', label: 'Number', hasOptions: false },
  { type: 'date', label: 'Date', hasOptions: false },
  { type: 'boolean', label: 'Yes / No', hasOptions: false },
  { type: 'checkbox', label: 'Checkbox', hasOptions: false },
  { type: 'single_choice', label: 'Single choice', hasOptions: true },
  { type: 'multiple_choice', label: 'Multiple choice', hasOptions: true }
]

/** Markers the AI uses to flag content it could not read reliably. */
export const UNCLEAR_MARKER = /\[\[(unclear|review):\s*([^\]]*)\]\]/g
