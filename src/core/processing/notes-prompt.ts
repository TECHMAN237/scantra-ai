import type { DocumentKind, NotesProcessingOptions, PageAnalysis, ProcessingMode } from '@shared/types'
import { LANGUAGES } from '@shared/constants'
import { ACADEMIC_OUTPUT_FORMAT, ACADEMIC_SYSTEM_INSTRUCTION } from './academic-instruction'

/**
 * Prompt builders for the Intelligent Notes pipeline. Pure functions: the preview shown to the user is the
 * exact text sent to the provider. Prompts are kept short on purpose — free-tier quotas are counted in tokens.
 */

export interface BuiltPrompt {
  system: string
  /** One entry per enabled operation, in plain language. */
  operations: { name: string; instruction: string }[]
  user: string
  outputFormat: string
  /** The exact text sent to the provider alongside the image(s). */
  full: string
}

const assemble = (system: string, operations: BuiltPrompt['operations'], user: string, outputFormat: string): BuiltPrompt => ({
  system,
  operations,
  user,
  outputFormat,
  full: `${user}\n\nOutput format:\n${outputFormat}`
})

function languageLabel(code: string): string | null {
  if (!code || code === 'auto') return null
  return LANGUAGES.find((l) => l.code === code)?.label ?? code
}

// ---------- Shared rules ----------

const coreRules = (redrawDiagrams: boolean) =>
  [
    'Absolute rules:',
    '- Never invent, guess or add content that is not visible on the page. Never summarise unless asked.',
    '- When a word or passage cannot be read with confidence, write your best reading inside [[unclear: ...]].',
    redrawDiagrams
      ? '- Diagrams and figures are redrawn as described below. When an element cannot be reproduced reliably (photo, decorative drawing, damaged area), insert [[review: short description]] at its position instead of inventing an interpretation.'
      : '- When an element cannot be transcribed reliably (diagram, drawing, damaged area), insert [[review: short description]] at its position instead of inventing an interpretation.',
    '- Preserve technical vocabulary, proper nouns, abbreviations, numbers and units exactly.'
  ].join('\n')

/** Internal drawing rules. Part of the system instructions, so they are only visible with developer access. */
const DIAGRAM_RULES = [
  'Diagrams and figures:',
  '- Redraw every diagram on the page (schema, flowchart, graph or chart, tree, table drawn as a figure, circuit, geometric figure, labelled drawing, mind map) at its exact position, as ONE standalone SVG inside a fenced block that starts with ```svg and ends with ```.',
  '- Be faithful: same shapes, relative positions, connections, arrow directions, axes, scales, values and labels as on the page. Never add a shape, label, value or data point that is not on the page; never complete a figure the author left unfinished.',
  '- Write labels exactly as on the page, in its language. Write "?" for a label you cannot read. Formulas inside a figure are written as plain text (x^2, a/b), not LaTeX.',
  '- SVG format: root <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H"> with W at most 800; elements limited to g, rect, circle, ellipse, line, polyline, polygon, path, text, tspan, defs, marker; presentation attributes only (fill, stroke, stroke-width, stroke-dasharray, font-size, font-family="sans-serif", text-anchor, transform, marker-end). Black or dark grey strokes, white or light fills, font-size 12 to 16. Arrows use a <marker> referenced with marker-end="url(#arrow)".',
  '- Never use <script>, <style>, <image>, <foreignObject>, <a>, external links, CSS, embedded images or animation.',
  '- Directly after the block, write one line in italics that names the figure, for example: *Figure: life cycle of a process*.',
  '- Keep the surrounding text out of the SVG: only what is part of the drawing goes inside it.'
].join('\n')

const MATH_RULES = [
  'Mathematics and science:',
  '- Write every formula, equation, fraction, root, integral, sum, limit, matrix, vector, subscript, superscript and Greek letter in LaTeX: inline as $...$, displayed on its own line as $$...$$.',
  '- Use \\frac{}{}, \\sqrt{}, \\int, \\sum, \\lim, x^{2}, x_{i}, \\vec{v}, \\begin{pmatrix}...\\end{pmatrix}, \\le, \\ge, \\neq, \\infty, \\partial.',
  '- Never replace a symbol you cannot read with a different symbol: use [[unclear: ...]] around the formula instead.'
].join('\n')

export const NOTES_OUTPUT_FORMAT = [
  'Return only the page content as Markdown — no introduction, no commentary, no code fence around the whole answer.',
  'Headings: # ## ###. Lists: "-" or "1.". Emphasis: **bold**, *italic*. Tables: Markdown tables.',
  'Math: $...$ inline, $$...$$ displayed (LaTeX).',
  'Semantic blocks (use only when the page clearly contains one):',
  ':::definition Title',
  'text',
  ':::',
  'Also :::theorem, :::example, :::proof, :::note, :::warning (same syntax).',
  'If the page is blank or unreadable, return exactly: [[review: no readable content on this page]]'
].join('\n')

const MARGIN_OUTPUT_FORMAT = [
  'Margin annotations go at the very end of the page, in one block (omit it when there are none):',
  ':::margin <the words "Margin notes" written in the language of the page>',
  '- <where it is> — <what it says or highlights>',
  ':::'
].join('\n')

const MARGIN_OPERATION = {
  name: 'Margin notes',
  instruction:
    'Look carefully at everything written outside the main text: in the margins and on the sides, above or between lines, in corners, on sticky notes, short reminders, circled, boxed, underlined or starred words, arrows pointing at a passage. ' +
    'Do not mix these annotations into the body. End the page with one :::margin block that summarises them as short bullet points, each saying where the annotation is (for example "left margin, beside the definition") and what it says or highlights. ' +
    'Report only what is visible; use [[unclear: ...]] for an annotation you cannot read. Omit the block entirely when the page has no such annotation.'
}

// ---------- Mode and document-kind instructions ----------

const MODE_OPERATIONS: Record<ProcessingMode, { name: string; instruction: string }[]> = {
  faithful: [
    { name: 'Faithful transcription', instruction: 'Transcribe every word in reading order, keeping the original wording, line and paragraph layout, spelling and punctuation. Use headings or lists only where the page visibly shows them.' }
  ],
  clean: [
    { name: 'Faithful transcription', instruction: 'Transcribe every word in reading order without omitting or rephrasing anything.' },
    { name: 'Language correction', instruction: 'Correct spelling, grammar and punctuation. Do not rephrase sentences or change terminology.' },
    { name: 'Formatting', instruction: 'Tidy spacing and line breaks; use headings and lists only where the page shows them.' }
  ],
  structure: [
    { name: 'Faithful transcription', instruction: 'Transcribe every word in reading order without omitting or rephrasing anything.' },
    { name: 'Language correction', instruction: 'Correct spelling, grammar and punctuation. Do not rephrase sentences or change terminology.' },
    { name: 'Structuring', instruction: 'Organise the content into headings, sections, paragraphs, bullet and numbered lists, and :::definition / :::theorem / :::example / :::proof blocks that reflect the page. Do not create headings without a basis on the page.' }
  ],
  enhanced: [
    { name: 'Faithful transcription', instruction: 'Transcribe every word without omitting anything.' },
    { name: 'Language correction', instruction: 'Correct spelling, grammar and punctuation while keeping the meaning and terminology.' },
    { name: 'Structuring', instruction: 'Organise the content into headings, sections, lists and :::definition / :::theorem / :::example / :::proof blocks.' },
    { name: 'Learning notes', instruction: 'Improve the pedagogical flow: group related ideas, make the progression explicit, add a one-line :::note block that clarifies a step ONLY when the page itself leaves it implicit. Any sentence you add that is not on the page must be inside a :::ai-suggestion block, never in the body.' }
  ],
  academic: [
    { name: 'Handwriting interpretation', instruction: 'Read every word of the page, using the context of the course for difficult handwriting; flag what stays ambiguous.' },
    { name: 'Academic reconstruction', instruction: 'Rewrite the full content in clear, correct academic language with a logical structure, keeping every detail and the professor\'s progression. Do not summarise.' },
    { name: 'Exercise verification', instruction: 'For each exercise or example: reconstruct the question, keep the handwritten solution as written, verify it independently and give the corrected solution with an explanation when it is wrong.' },
    { name: 'Technical accuracy', instruction: 'Recheck formulas, calculations, algorithms and code; write mathematics in LaTeX.' }
  ]
}

const KIND_RULES: Record<DocumentKind, string | null> = {
  general: null,
  math_science: 'This is a mathematics or science document: transcribe every formula in LaTeX exactly as written, keep derivation steps in order and keep units.',
  lecture: 'This is a lecture or course: keep the lecturer\'s section numbering, examples and remarks in order.',
  literature: 'This is a humanities document: keep quotations verbatim with their quotation marks and keep citations.'
}

export function describeNotesOperations(options: NotesProcessingOptions): BuiltPrompt['operations'] {
  return options.marginNotes ? [...MODE_OPERATIONS[options.mode], MARGIN_OPERATION] : MODE_OPERATIONS[options.mode]
}

/** Output format of the extraction prompt; the margin block is described only when margin notes are enabled. */
export function notesOutputFormat(options: NotesProcessingOptions): string {
  return [NOTES_OUTPUT_FORMAT, ...(options.mode === 'academic' ? [ACADEMIC_OUTPUT_FORMAT] : []), ...(options.marginNotes ? [MARGIN_OUTPUT_FORMAT] : [])].join('\n')
}

// ---------- Stage 1: page analysis ----------

export const PAGE_ANALYSIS_OUTPUT = [
  'Return one JSON object only:',
  '{"detectedPageNumber": number|null, "topic": "short topic", "headings": ["..."], "firstWords": "first ~12 words", "lastWords": "last ~12 words",',
  ' "startsMidSentence": bool, "endsMidSentence": bool, "contentKinds": ["text","math","table","diagram","list","example","definition","proof","code"],',
  ' "referencesEarlier": ["equation (3)", "the definition above", ...], "summary": "2-3 sentences"}'
].join('\n')

export function buildPageAnalysisPrompt(input: { documentTitle: string; language: string; documentKind: DocumentKind }): BuiltPrompt {
  const system = [
    'You are a document analyst inside Scantra AI. You look at one photographed page of handwritten or printed notes and describe it; you do not transcribe it.',
    'Report only what is visible. If no page number is written on the page, detectedPageNumber is null.'
  ].join('\n')
  const language = languageLabel(input.language)
  const user = [
    `Document: "${input.documentTitle}"`,
    language ? `Language: ${language}.` : '',
    KIND_RULES[input.documentKind] ?? '',
    'Describe this page for ordering and gap detection: its topic, headings, how it starts and ends, and what it relies on from earlier pages.'
  ]
    .filter(Boolean)
    .join('\n')
  return assemble(system, [{ name: 'Page analysis', instruction: 'Describe the page without transcribing it.' }], user, PAGE_ANALYSIS_OUTPUT)
}

// ---------- Stage 2: document analysis (text only) ----------

export interface PageSummaryForAnalysis {
  label: string
  importIndex: number
  currentPosition: number
  locked: boolean
  analysis: PageAnalysis
}

export const DOCUMENT_ANALYSIS_OUTPUT = [
  'Return one JSON object only:',
  '{"subject": "...", "outline": ["major section", ...],',
  ' "order": [{"page": "P3", "confidence": "high|medium|low", "reason": "short"}, ...]  // every page exactly once, in reading order,',
  ' "gaps": [{"after": "P2"|null, "before": "P3"|null, "severity": "possible|likely", "description": "what looks incomplete", "evidence": "why", "suspectedTopic": "..."|null}],',
  ' "overallConfidence": "high|medium|low", "notes": "one or two sentences"}'
].join('\n')

export function buildDocumentAnalysisPrompt(input: { documentTitle: string; pages: PageSummaryForAnalysis[] }): BuiltPrompt {
  const system = [
    'You are a document analyst inside Scantra AI. You receive descriptions of the pages of one handwritten document and reconstruct its logical order and structure.',
    'Order pages using content: sentence continuation, section numbering, formula progression, definitions before their use, examples after their topic, written page numbers.',
    'Be cautious about gaps: teachers skip steps. Report a gap only when a page clearly relies on content that no other page provides, or a sentence/derivation is cut and no page continues it.',
    'Never claim certainty you do not have: use "low" confidence when the content gives no clue.'
  ].join('\n')
  const pages = input.pages
    .map((page) => {
      const a = page.analysis
      return [
        `${page.label} (imported #${page.importIndex + 1}, currently position ${page.currentPosition + 1}${page.locked ? ', LOCKED by user' : ''})`,
        `  page number on page: ${a.detectedPageNumber ?? 'none'} | topic: ${a.topic} | headings: ${a.headings.join(' / ') || '—'}`,
        `  starts: "${a.firstWords}"${a.startsMidSentence ? ' (mid-sentence)' : ''} | ends: "${a.lastWords}"${a.endsMidSentence ? ' (mid-sentence)' : ''}`,
        `  kinds: ${a.contentKinds.join(', ') || '—'} | relies on: ${a.referencesEarlier.join('; ') || '—'}`,
        `  summary: ${a.summary}`
      ].join('\n')
    })
    .join('\n')
  const user = [
    `Document: "${input.documentTitle}" — ${input.pages.length} pages.`,
    'Pages (the current order is the user\'s import order and may be wrong):',
    pages,
    '',
    'Tasks: 1) identify the subject and outline; 2) give the most probable reading order with a confidence per page; 3) list possible missing content between consecutive pages of YOUR order.'
  ].join('\n')
  return assemble(
    system,
    [
      { name: 'Reconstruct chronology', instruction: 'Infer the reading order from content.' },
      { name: 'Detect gaps', instruction: 'Flag probable missing pages or cut derivations, cautiously.' }
    ],
    user,
    DOCUMENT_ANALYSIS_OUTPUT
  )
}

// ---------- Stage 3: contextual extraction ----------

export interface NotesPromptInput {
  documentTitle: string
  language: string
  pageNumber: number
  totalPages: number
  options: NotesProcessingOptions
  /** Context from the analysis stage, when available. */
  context?: {
    subject?: string
    outline?: string[]
    thisPage?: PageAnalysis | null
    previous?: PageAnalysis | null
    next?: PageAnalysis | null
    /** Shared document context of a whole-document transformation, built from the pages already reconstructed. */
    document?: DocumentContext
  }
}

/** What the pages already reconstructed tell the next one: where we are in the course, and how the last page ended. */
export interface DocumentContext {
  /** Headings reconstructed so far, in order (the most recent last). */
  outline: string[]
  /** Titles of the definitions and theorems already established. */
  established: string[]
  /** The end of the previous page's reconstruction, verbatim. */
  previousTail: string
  /** True when the previous page stopped in the middle of a sentence. */
  previousEndsMidSentence: boolean
  /** Kind of the block the previous page was in when it ended (an exercise left open, for example). */
  previousOpenBlock: string | null
}

/** Builds the extraction prompt for one page. Deterministic: same inputs, same text. */
export function buildNotesPrompt(input: NotesPromptInput): BuiltPrompt {
  const operations = describeNotesOperations(input.options)
  const system =
    input.options.mode === 'academic'
      ? [ACADEMIC_SYSTEM_INSTRUCTION, ...(input.options.redrawDiagrams ? [DIAGRAM_RULES] : [])].join('\n\n')
      : [
          'You are a meticulous transcription assistant inside Scantra AI, a document digitisation tool.',
          'You receive a photograph or scan of one handwritten or printed page and reconstruct it as a clean, structured document page.',
          coreRules(input.options.redrawDiagrams),
          MATH_RULES,
          ...(input.options.redrawDiagrams ? [DIAGRAM_RULES] : [])
        ].join('\n')

  const language = languageLabel(input.language)
  const lines = [
    `Document: "${input.documentTitle}" — page ${input.pageNumber} of ${input.totalPages}.`,
    language ? `Write in ${language}.` : 'Write in the language used on the page.'
  ]
  const kindRule = KIND_RULES[input.options.documentKind]
  if (kindRule) lines.push(kindRule)

  const ctx = input.context
  if (ctx?.subject) lines.push(`Subject of the whole document: ${ctx.subject}.`)
  if (ctx?.outline?.length) lines.push(`Outline: ${ctx.outline.slice(0, 12).join(' › ')}.`)
  if (ctx?.thisPage) lines.push(`This page covers: ${ctx.thisPage.topic}.`)
  if (ctx?.previous) {
    lines.push(`Previous page ends with: "${ctx.previous.lastWords}"${ctx.previous.endsMidSentence ? ' — continue it directly, without a new heading.' : '.'}`)
  } else if (input.pageNumber > 1) {
    lines.push('If the page starts mid-sentence, continue directly without adding a heading.')
  }
  if (ctx?.next) lines.push(`Next page starts with: "${ctx.next.firstWords}" — do not complete sentences that continue there.`)

  const doc = ctx?.document
  if (doc) {
    lines.push('', 'Document context (pages already reconstructed — this page continues them):')
    if (doc.outline.length) lines.push(`- Sections so far: ${doc.outline.slice(-15).join(' › ')}`)
    if (doc.established.length) lines.push(`- Already defined (do not redefine, refer to them): ${doc.established.slice(-20).join('; ')}`)
    if (doc.previousTail) lines.push(`- The previous page ends with:\n"""\n${doc.previousTail}\n"""`)
    if (doc.previousOpenBlock) {
      lines.push(`- The previous page stopped inside a ${doc.previousOpenBlock} block: if this page continues it, open a :::${doc.previousOpenBlock} block titled "(continued)" and go on from where it stopped.`)
    } else if (doc.previousEndsMidSentence) {
      lines.push('- The previous page stopped mid-sentence: start with the rest of that sentence, with no heading before it.')
    }
    lines.push('- Continue the course seamlessly: do not repeat the headings, definitions or text above; start a new heading only when this page starts a new topic.')
  }

  lines.push('', 'Operations:')
  operations.forEach((op, index) => lines.push(`${index + 1}. ${op.name}: ${op.instruction}`))
  const custom = input.options.customInstructions.trim()
  if (custom) lines.push('', 'Additional instructions from the user (they take priority):', custom)

  return assemble(system, operations, lines.join('\n'), notesOutputFormat(input.options))
}

// ---------- Gap reconstruction suggestion (text only, clearly labelled) ----------

export const GAP_SUGGESTION_OUTPUT = [
  'Return one JSON object only: {"content": "Markdown of the suggested missing explanation (may use $...$ math)", "rationale": "why this is likely", "confidence": "high|medium|low"}'
].join('\n')

export function buildGapSuggestionPrompt(input: {
  documentTitle: string
  subject: string
  description: string
  evidence: string
  suspectedTopic: string | null
  beforeExcerpt: string | null
  afterExcerpt: string | null
}): BuiltPrompt {
  const system = [
    'You are a teaching assistant inside Scantra AI. A handwritten course appears to be missing content between two pages.',
    'Write the shortest explanation that would bridge the two pages. It will be shown to the user with a prominent "AI suggested — not in the original" label, so stay factual and generic; never pretend to know what the teacher wrote.'
  ].join('\n')
  const user = [
    `Document: "${input.documentTitle}"${input.subject ? ` — subject: ${input.subject}` : ''}.`,
    `Suspected gap: ${input.description}`,
    `Evidence: ${input.evidence}`,
    input.suspectedTopic ? `Suspected missing topic: ${input.suspectedTopic}` : '',
    input.beforeExcerpt ? `End of the page before the gap:\n"""\n${input.beforeExcerpt}\n"""` : '',
    input.afterExcerpt ? `Start of the page after the gap:\n"""\n${input.afterExcerpt}\n"""` : ''
  ]
    .filter(Boolean)
    .join('\n')
  return assemble(system, [{ name: 'Suggest reconstruction', instruction: 'Propose bridging content, clearly labelled.' }], user, GAP_SUGGESTION_OUTPUT)
}
