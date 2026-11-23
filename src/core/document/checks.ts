import katex from 'katex'
import type { ContentCheck } from '@shared/types'
import { parseDocument, walkBlocks, walkInline, type DocumentIR } from './ir'

/**
 * Pre-export validation. Finds anything that would print badly or that still needs a human decision:
 * replacement characters (the "square boxes"), control characters, LaTeX KaTeX cannot parse, uncertainty
 * markers left in the text, and AI-suggested blocks that are still in the document.
 */

const REPLACEMENT = /�/
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/
const PRIVATE_USE = /[-]/

export function isValidLatex(latex: string): { ok: true } | { ok: false; message: string } {
  try {
    katex.renderToString(latex, { throwOnError: true, displayMode: false, strict: 'ignore' })
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, '') : String(error)
    return { ok: false, message }
  }
}

const snippetOf = (text: string, index: number, span = 40): string => {
  const start = Math.max(0, index - span / 2)
  return text.slice(start, Math.min(text.length, index + span / 2)).replace(/\s+/g, ' ').trim()
}

export function checkPageContent(pageId: string | null, markdown: string): ContentCheck[] {
  const checks: ContentCheck[] = []
  if (!markdown.trim()) {
    checks.push({ kind: 'empty_page', pageId, message: 'This page has no content and will be skipped.', snippet: null })
    return checks
  }
  const replacement = REPLACEMENT.exec(markdown)
  if (replacement) {
    checks.push({
      kind: 'replacement_char',
      pageId,
      message: 'The text contains the replacement character "�", which prints as a box. Correct the affected word.',
      snippet: snippetOf(markdown, replacement.index)
    })
  }
  const control = CONTROL.exec(markdown) ?? PRIVATE_USE.exec(markdown)
  if (control) {
    checks.push({
      kind: 'control_char',
      pageId,
      message: 'The text contains an invisible control or private-use character that may print incorrectly.',
      snippet: snippetOf(markdown, control.index)
    })
  }

  const ir = parseDocument(markdown)
  let markers = 0
  let suggestions = 0
  const inspectInline = (nodes: Parameters<typeof walkInline>[0]) =>
    walkInline(nodes, (node) => {
      if (node.type === 'marker') markers++
      if (node.type === 'math') {
        const result = isValidLatex(node.latex)
        if (!result.ok) {
          checks.push({ kind: 'invalid_math', pageId, message: `A formula could not be parsed: ${result.message}`, snippet: node.latex.slice(0, 80) })
        }
      }
    })
  walkBlocks(ir.blocks, (block) => {
    if (block.type === 'heading' || block.type === 'paragraph') inspectInline(block.children)
    else if (block.type === 'table') {
      block.header.forEach(inspectInline)
      block.rows.forEach((row) => row.forEach(inspectInline))
    } else if (block.type === 'math') {
      const result = isValidLatex(block.latex)
      if (!result.ok) {
        checks.push({ kind: 'invalid_math', pageId, message: `An equation could not be parsed: ${result.message}`, snippet: block.latex.slice(0, 80) })
      }
    } else if (block.type === 'diagram' && block.svg === null) {
      checks.push({
        kind: 'invalid_diagram',
        pageId,
        message: 'A diagram redrawn by the AI could not be used and prints as a "to review" note. Fix its SVG in the editor or reprocess the page.',
        snippet: block.source.slice(0, 80)
      })
    } else if (block.type === 'callout' && block.kind === 'ai-suggestion') suggestions++
  })
  if (markers > 0) {
    checks.push({
      kind: 'review_marker',
      pageId,
      message: `${markers} passage${markers === 1 ? '' : 's'} still marked as uncertain. Check against the source and remove the [[…]] marker.`,
      snippet: null
    })
  }
  if (suggestions > 0) {
    checks.push({
      kind: 'ai_suggestion',
      pageId,
      message: `${suggestions} AI-suggested block${suggestions === 1 ? '' : 's'} will be printed with a clear "not in the original" label.`,
      snippet: null
    })
  }
  return checks
}

export function checkDocument(pages: { id: string; content: string | null }[]): ContentCheck[] {
  return pages.flatMap((page) => (page.content === null ? [] : checkPageContent(page.id, page.content)))
}

/** Counts of each kind, for badges. */
export function summarizeChecks(checks: ContentCheck[]): Record<ContentCheck['kind'], number> {
  const summary: Record<ContentCheck['kind'], number> = {
    replacement_char: 0,
    control_char: 0,
    invalid_math: 0,
    invalid_diagram: 0,
    review_marker: 0,
    ai_suggestion: 0,
    empty_page: 0
  }
  for (const check of checks) summary[check.kind]++
  return summary
}

export type { DocumentIR }
