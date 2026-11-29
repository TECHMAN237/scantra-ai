import type { PromptView, SystemPromptEntry } from '@shared/types'
import { DEFAULT_NOTES_OPTIONS } from '@shared/constants'
import { buildDocumentAnalysisPrompt, buildGapSuggestionPrompt, buildNotesPrompt, buildPageAnalysisPrompt, type BuiltPrompt } from './notes-prompt'
import { buildExtractionPrompt } from './extraction-prompt'
import { ACADEMIC_INSTRUCTION_VERSION, VERIFICATION_SYSTEM_INSTRUCTION } from './academic-instruction'

/**
 * Prompts are built only in the main process. What reaches the renderer is a PromptView: the system
 * instructions are removed unless developer access is unlocked.
 */
export function toPromptView(prompt: BuiltPrompt, showSystem: boolean): PromptView {
  return { system: showSystem ? prompt.system : null, operations: prompt.operations, user: prompt.user, outputFormat: prompt.outputFormat, full: prompt.full }
}

/** Every system prompt of the application, for the developer panel. */
export function systemPromptCatalog(): SystemPromptEntry[] {
  const notes = (redrawDiagrams: boolean) =>
    buildNotesPrompt({ documentTitle: '', language: 'auto', pageNumber: 1, totalPages: 1, options: { ...DEFAULT_NOTES_OPTIONS, redrawDiagrams } }).system
  return [
    {
      id: 'academic',
      name: `Academic reconstruction · ${ACADEMIC_INSTRUCTION_VERSION}`,
      description: 'Whole-document transformation (Convert a scan) and the "Academic reconstruction" mode. Source: src/core/processing/academic-instruction.ts.',
      text: buildNotesPrompt({ documentTitle: '', language: 'auto', pageNumber: 1, totalPages: 1, options: { ...DEFAULT_NOTES_OPTIONS, mode: 'academic' } }).system
    },
    { id: 'verification', name: 'Exercise verification', description: 'Independent check of every exercise after the pages are reconstructed (text only).', text: VERIFICATION_SYSTEM_INSTRUCTION },
    { id: 'notes', name: 'Page transcription', description: 'Sent with each page image. This version has diagram redrawing on (the default).', text: notes(true) },
    { id: 'notes-no-diagrams', name: 'Page transcription — diagrams off', description: 'Used when "Redraw diagrams" is turned off for a document.', text: notes(false) },
    { id: 'page-analysis', name: 'Page analysis', description: 'Describes a page for ordering and gap detection.', text: buildPageAnalysisPrompt({ documentTitle: '', language: 'auto', documentKind: 'general' }).system },
    { id: 'document-analysis', name: 'Document analysis', description: 'Reconstructs the reading order and detects gaps (text only).', text: buildDocumentAnalysisPrompt({ documentTitle: '', pages: [] }).system },
    {
      id: 'gap-suggestion',
      name: 'Gap suggestion',
      description: 'Proposes bridging content for a suspected gap.',
      text: buildGapSuggestionPrompt({ documentTitle: '', subject: '', description: '', evidence: '', suspectedTopic: null, beforeExcerpt: null, afterExcerpt: null }).system
    },
    { id: 'form-extraction', name: 'Form extraction', description: 'Data extraction projects: fills the schema from a form.', text: buildExtractionPrompt({ projectName: '', fields: [], pageCount: 1, customInstructions: '' }).system }
  ]
}
