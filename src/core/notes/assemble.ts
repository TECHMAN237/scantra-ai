import type { DocumentContext } from '@core/processing/notes-prompt'

/**
 * Document-level logic of a whole-document transformation. Pure functions over the Markdown of the pages, in order:
 *  - the shared context handed to each page (what the previous pages established and how the last one ended),
 *  - the assembly of the pages into one document (content split by a page break is joined again),
 *  - the exercises of the document, grouped across page breaks, and the application of their verification.
 */

const OPEN = /^:::([a-z-]+)(?:[ \t]+(.*?))?[ \t]*$/
const CLOSE = /^:::[ \t]*$/
const FENCE = /^(```|~~~)/
const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/
/** A text that ends like this is complete: punctuation, closing brackets or quotes, displayed math, a closed block. */
const COMPLETE_END = /([.!?:;…)\]»"'”`$]|:::)\s*$/
const CONTINUED = /\((continued|suite|continuation|fortsetzung|continuación)\)/i

// ---------- Shared context ----------

/** What the pages reconstructed so far tell the next page. */
export function documentContextFrom(previousPages: string[]): DocumentContext {
  const outline: string[] = []
  const established: string[] = []
  for (const content of previousPages) {
    let fenced = false
    for (const line of content.split('\n')) {
      if (FENCE.test(line.trim())) fenced = !fenced
      if (fenced) continue
      const heading = HEADING.exec(line)
      if (heading && heading[1].length <= 3) outline.push(heading[2].trim())
      const open = OPEN.exec(line.trim())
      if (open && (open[1] === 'definition' || open[1] === 'theorem') && open[2] && !CONTINUED.test(open[2])) established.push(open[2].trim())
    }
  }
  const last = (previousPages[previousPages.length - 1] ?? '').trimEnd()
  const openBlock = unclosedBlock(last)
  return {
    outline,
    established,
    previousTail: last.length > 900 ? `…${last.slice(-900)}` : last,
    previousEndsMidSentence: !!last && !openBlock && !COMPLETE_END.test(last),
    previousOpenBlock: openBlock
  }
}

/** Kind of the outermost block still open at the end of the text, if any. */
function unclosedBlock(markdown: string): string | null {
  const stack: string[] = []
  let fenced = false
  for (const raw of markdown.split('\n')) {
    const line = raw.trim()
    if (FENCE.test(line)) fenced = !fenced
    if (fenced) continue
    const open = OPEN.exec(line)
    if (open) stack.push(open[1])
    else if (CLOSE.test(line)) stack.pop()
  }
  return stack[0] ?? null
}

// ---------- Assembly ----------

/**
 * Joins the pages into one document: a sentence cut by the page break is joined again, a block the next page marks
 * as "(continued)" is merged into the one the previous page ended with, and heading levels never skip a level.
 */
export function assembleDocument(pages: string[]): string {
  let out = ''
  for (const raw of pages.map((page) => page.trim()).filter(Boolean)) {
    if (!out) {
      out = raw
      continue
    }
    const continuedBlock = /^:::([a-z-]+)[ \t]+[^\n]*$/m.exec(raw.split('\n')[0] ?? '')
    const previousLines = out.split('\n')
    const lastBlockKind = closingBlockKind(previousLines)
    if (continuedBlock && CONTINUED.test(raw.split('\n')[0]) && lastBlockKind === continuedBlock[1]) {
      // Remove the closing ::: of the previous page and the opening line of the continuation.
      out = `${previousLines.slice(0, -1).join('\n').trimEnd()}\n${raw.split('\n').slice(1).join('\n')}`
    } else if (!COMPLETE_END.test(out) && /^[a-zà-ÿ(,]/.test(raw)) {
      // A sentence cut by the page break.
      out = `${out} ${raw}`
    } else {
      out = `${out}\n\n${raw}`
    }
  }
  return normalizeHeadings(out)
}

/** Kind of the block closed by the last line, when the text ends with a closing ::: (else null). */
function closingBlockKind(lines: string[]): string | null {
  if (!CLOSE.test((lines[lines.length - 1] ?? '').trim())) return null
  let depth = 0
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index].trim()
    if (CLOSE.test(line)) depth++
    else {
      const open = OPEN.exec(line)
      if (open && --depth === 0) return open[1]
    }
  }
  return null
}

/** A heading is at most one level deeper than the previous one (## then #### becomes ## then ###). */
export function normalizeHeadings(markdown: string): string {
  let fenced = false
  let previous = 0
  return markdown
    .split('\n')
    .map((line) => {
      if (FENCE.test(line.trim())) fenced = !fenced
      if (fenced) return line
      const heading = HEADING.exec(line)
      if (!heading) return line
      const level = previous === 0 ? heading[1].length : Math.min(heading[1].length, previous + 1)
      previous = level
      return `${'#'.repeat(level)} ${heading[2].trim()}`
    })
    .join('\n')
}

// ---------- Exercises and verification ----------

interface BlockRef {
  page: number
  kind: string
  title: string
  /** Line index of the opening ::: line and of the closing ::: line in the page. */
  start: number
  end: number
  body: string
}

export interface ExerciseGroup {
  id: string
  question: string
  original: string
  proposed: string
  /** The correction block to replace, or null when one must be inserted after `anchor`. */
  correction: BlockRef | null
  anchor: BlockRef
  verified: boolean
}

/** Titles given to a correction once the verification stage has processed it. */
export const VERIFIED_TITLE = 'Verified'
export const UNVERIFIABLE_TITLE = 'Could not be verified'
const isVerifiedTitle = (title: string) => title === VERIFIED_TITLE || title === UNVERIFIABLE_TITLE

type ScanEvent = { type: 'block'; block: BlockRef } | { type: 'text' }

function scanPage(content: string, page: number): ScanEvent[] {
  const lines = content.split('\n')
  const events: ScanEvent[] = []
  let fenced = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim()
    if (FENCE.test(line)) fenced = !fenced
    if (fenced) {
      events.push({ type: 'text' })
      continue
    }
    const open = OPEN.exec(line)
    if (open) {
      let depth = 1
      let end = index + 1
      let innerFence = false
      for (; end < lines.length; end++) {
        const inner = lines[end].trim()
        if (FENCE.test(inner)) innerFence = !innerFence
        if (innerFence) continue
        if (OPEN.test(inner)) depth++
        else if (CLOSE.test(inner) && --depth === 0) break
      }
      end = Math.min(end, lines.length - 1)
      events.push({ type: 'block', block: { page, kind: open[1], title: (open[2] ?? '').trim(), start: index, end, body: lines.slice(index + 1, end).join('\n').trim() } })
      index = end
    } else if (line) {
      events.push({ type: 'text' })
    }
  }
  return events
}

/**
 * Exercise groups of the document, in order: a question (:::exercise), the solution as written (:::solution) and the
 * proposed correction (:::correction). A group may continue on the next page when that page starts with its blocks.
 */
export function findExercises(pages: string[]): ExerciseGroup[] {
  const groups: ExerciseGroup[] = []
  let current: ExerciseGroup | null = null
  pages.forEach((content, page) => {
    for (const event of scanPage(content, page)) {
      if (event.type === 'text') {
        current = null
        continue
      }
      const { block } = event
      if (block.kind === 'exercise') {
        if (current && CONTINUED.test(block.title)) {
          current.question += `\n${block.body}`
          current.anchor = block
        } else {
          current = { id: `E${groups.length + 1}`, question: block.body, original: '', proposed: '', correction: null, anchor: block, verified: false }
          groups.push(current)
        }
      } else if (current && block.kind === 'solution') {
        current.original = current.original ? `${current.original}\n${block.body}` : block.body
        current.anchor = block
      } else if (current && block.kind === 'correction') {
        current.correction = block
        current.proposed = block.body
        current.verified = isVerifiedTitle(block.title)
        current.anchor = block
      } else {
        current = null
      }
    }
  })
  return groups
}

export interface VerificationResult {
  verdict: 'confirmed' | 'corrected' | 'insufficient'
  solution: string
  explanation: string
}

function correctionBlock(result: VerificationResult): string {
  if (result.verdict === 'insufficient') {
    return [`:::correction ${UNVERIFIABLE_TITLE}`, result.explanation.trim() || 'The available information is not sufficient to establish the correct answer.', ':::'].join('\n')
  }
  const lines = [`:::correction ${VERIFIED_TITLE}`, result.solution.trim()]
  if (result.verdict === 'corrected' && result.explanation.trim()) lines.push('', `**What was wrong:** ${result.explanation.trim()}`)
  lines.push(':::')
  return lines.join('\n')
}

/**
 * Writes the verified corrections into the pages: an existing correction block is replaced, otherwise one is inserted
 * after the last block of the exercise. Returns the new page contents (unchanged pages are returned as they were).
 */
export function applyVerification(pages: string[], groups: ExerciseGroup[], results: Map<string, VerificationResult>): string[] {
  const edits = new Map<number, { start: number; end: number; text: string }[]>()
  for (const group of groups) {
    const result = results.get(group.id)
    if (!result) continue
    const target = group.correction
    const edit = target
      ? { start: target.start, end: target.end, text: correctionBlock(result) }
      : { start: group.anchor.end + 1, end: group.anchor.end, text: `\n${correctionBlock(result)}` }
    const page = target ? target.page : group.anchor.page
    edits.set(page, [...(edits.get(page) ?? []), edit])
  }
  return pages.map((content, page) => {
    const pageEdits = edits.get(page)
    if (!pageEdits) return content
    const lines = content.split('\n')
    for (const edit of [...pageEdits].sort((a, b) => b.start - a.start)) {
      lines.splice(edit.start, edit.end - edit.start + 1, ...edit.text.split('\n'))
    }
    return lines.join('\n')
  })
}

/** Reads the verification stage's JSON answer; items with unknown ids or no usable content are dropped. */
export function parseVerificationOutput(json: unknown, ids: string[]): Map<string, VerificationResult> {
  const results = new Map<string, VerificationResult>()
  const root = json && typeof json === 'object' ? (json as { items?: unknown }) : {}
  const items = Array.isArray(root.items) ? root.items : Array.isArray(json) ? json : []
  for (const item of items as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id ?? '')
    if (!ids.includes(id)) continue
    const verdict = item.verdict === 'corrected' || item.verdict === 'insufficient' ? item.verdict : 'confirmed'
    const solution = typeof item.solution === 'string' ? item.solution : ''
    const explanation = typeof item.explanation === 'string' ? item.explanation : ''
    if (verdict !== 'insufficient' && !solution.trim()) continue
    results.set(id, { verdict, solution, explanation })
  }
  return results
}
