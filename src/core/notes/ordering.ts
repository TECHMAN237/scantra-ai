import { createHash } from 'node:crypto'
import type { Confidence, GapAlert, OrderProposalEntry, PageAnalysis } from '@shared/types'
import { AppError } from '@shared/errors'

/**
 * Page chronology and gap logic. Pure functions over page analyses and the AI's document-level answer,
 * so the behaviour is testable without a provider.
 */

export interface AnalyzedPage {
  id: string
  position: number
  importIndex: number
  locked: boolean
  analysis: PageAnalysis
}

export const pageLabel = (index: number): string => `P${index + 1}`

/** Identity of the inputs of a document analysis: changes whenever a page is added, removed or re-analysed. */
export function analysisInputHash(pages: { id: string; analysis: PageAnalysis | null }[]): string {
  const hash = createHash('sha256')
  for (const page of pages) hash.update(`${page.id}:${page.analysis?.sourceHash ?? 'none'}|`)
  return hash.digest('hex').slice(0, 32)
}

export function pageSourceHash(sha256: string, rotation: number): string {
  return createHash('sha256').update(`${sha256}:${rotation}`).digest('hex').slice(0, 32)
}

// ---------- Parsing the AI's answer ----------

const asString = (value: unknown, max = 500): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const asConfidence = (value: unknown): Confidence => (value === 'high' || value === 'medium' || value === 'low' ? value : 'low')

export function parsePageAnalysisOutput(json: unknown, sourceHash: string, model: string): PageAnalysis {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new AppError('INVALID_AI_OUTPUT', 'The page analysis was not a JSON object.')
  const root = json as Record<string, unknown>
  const kinds = new Set(['text', 'math', 'table', 'diagram', 'list', 'example', 'definition', 'proof', 'code'])
  const number = root.detectedPageNumber
  return {
    detectedPageNumber: typeof number === 'number' && Number.isInteger(number) && number > 0 ? number : typeof number === 'string' && /^\d{1,4}$/.test(number.trim()) ? Number(number) : null,
    topic: asString(root.topic, 200) || 'Untitled',
    headings: Array.isArray(root.headings) ? root.headings.map((item) => asString(item, 200)).filter(Boolean).slice(0, 20) : [],
    firstWords: asString(root.firstWords, 200),
    lastWords: asString(root.lastWords, 200),
    startsMidSentence: root.startsMidSentence === true,
    endsMidSentence: root.endsMidSentence === true,
    contentKinds: Array.isArray(root.contentKinds)
      ? (root.contentKinds.map(String).filter((kind) => kinds.has(kind)) as PageAnalysis['contentKinds'])
      : [],
    referencesEarlier: Array.isArray(root.referencesEarlier) ? root.referencesEarlier.map((item) => asString(item, 200)).filter(Boolean).slice(0, 20) : [],
    summary: asString(root.summary, 1000),
    sourceHash,
    model,
    analyzedAt: Date.now()
  }
}

export interface ParsedDocumentAnalysis {
  subject: string
  outline: string[]
  proposal: OrderProposalEntry[]
  gaps: Omit<GapAlert, 'id' | 'documentId' | 'status' | 'suggestion' | 'createdAt'>[]
  overallConfidence: Confidence
  notes: string
}

/**
 * Validates the document-level answer. The order must mention every page exactly once; pages the model forgot are
 * appended in their current order with low confidence, duplicates and unknown labels are dropped.
 */
export function parseDocumentAnalysisOutput(json: unknown, pages: AnalyzedPage[]): ParsedDocumentAnalysis {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new AppError('INVALID_AI_OUTPUT', 'The document analysis was not a JSON object.')
  const root = json as Record<string, unknown>
  const byLabel = new Map(pages.map((page, index) => [pageLabel(index), page.id]))
  const resolve = (value: unknown): string | null => {
    if (typeof value !== 'string') return null
    const label = value.trim().toUpperCase()
    return byLabel.get(label) ?? (/^\d+$/.test(label) ? byLabel.get(`P${label}`) ?? null : null)
  }

  const seen = new Set<string>()
  const proposal: OrderProposalEntry[] = []
  for (const entry of Array.isArray(root.order) ? root.order : []) {
    const item = (entry && typeof entry === 'object' ? entry : { page: entry }) as Record<string, unknown>
    const pageId = resolve(item.page)
    if (!pageId || seen.has(pageId)) continue
    seen.add(pageId)
    proposal.push({ pageId, position: proposal.length, confidence: asConfidence(item.confidence), reason: asString(item.reason, 300) })
  }
  for (const page of [...pages].sort((a, b) => a.position - b.position)) {
    if (!seen.has(page.id)) proposal.push({ pageId: page.id, position: proposal.length, confidence: 'low', reason: 'Not placed by the analysis; kept in its current position.' })
  }

  const gaps: ParsedDocumentAnalysis['gaps'] = []
  for (const entry of Array.isArray(root.gaps) ? root.gaps.slice(0, 30) : []) {
    if (!entry || typeof entry !== 'object') continue
    const gap = entry as Record<string, unknown>
    const description = asString(gap.description, 600)
    if (!description) continue
    gaps.push({
      afterPageId: resolve(gap.after),
      beforePageId: resolve(gap.before),
      severity: gap.severity === 'likely' ? 'likely' : 'possible',
      description,
      evidence: asString(gap.evidence, 600),
      suspectedTopic: asString(gap.suspectedTopic, 200) || null
    })
  }

  return {
    subject: asString(root.subject, 300),
    outline: Array.isArray(root.outline) ? root.outline.map((item) => asString(item, 200)).filter(Boolean).slice(0, 40) : [],
    proposal,
    gaps,
    overallConfidence: asConfidence(root.overallConfidence),
    notes: asString(root.notes, 1000)
  }
}

// ---------- Deterministic complements ----------

/**
 * When every page carries a distinct handwritten page number, that order is more reliable than any inference:
 * it replaces the proposal with high confidence. Missing numbers in the sequence become "likely" gaps.
 */
export function applyDetectedNumbers(pages: AnalyzedPage[], parsed: ParsedDocumentAnalysis): ParsedDocumentAnalysis {
  const numbered = pages.filter((page) => page.analysis.detectedPageNumber !== null)
  const numbers = numbered.map((page) => page.analysis.detectedPageNumber as number)
  if (numbered.length !== pages.length || new Set(numbers).size !== numbers.length || pages.length < 2) return parsed

  const sorted = [...numbered].sort((a, b) => (a.analysis.detectedPageNumber as number) - (b.analysis.detectedPageNumber as number))
  const proposal: OrderProposalEntry[] = sorted.map((page, position) => ({
    pageId: page.id,
    position,
    confidence: 'high',
    reason: `Page number ${page.analysis.detectedPageNumber} written on the page.`
  }))
  const gaps = [...parsed.gaps]
  for (let index = 1; index < sorted.length; index++) {
    const previous = sorted[index - 1].analysis.detectedPageNumber as number
    const current = sorted[index].analysis.detectedPageNumber as number
    if (current - previous > 1) {
      const missing = current - previous - 1
      const already = gaps.some((gap) => gap.afterPageId === sorted[index - 1].id && gap.beforePageId === sorted[index].id)
      if (!already) {
        gaps.push({
          afterPageId: sorted[index - 1].id,
          beforePageId: sorted[index].id,
          severity: 'likely',
          description: `${missing} page${missing === 1 ? '' : 's'} appear to be missing between page ${previous} and page ${current}.`,
          evidence: `The handwritten page numbers jump from ${previous} to ${current}.`,
          suspectedTopic: null
        })
      }
    }
  }
  return { ...parsed, proposal, gaps, overallConfidence: 'high' }
}

/** True when the proposal would change the current order. */
export function proposalDiffers(current: string[], proposal: OrderProposalEntry[]): boolean {
  const proposed = [...proposal].sort((a, b) => a.position - b.position).map((entry) => entry.pageId)
  return proposed.length !== current.length || proposed.some((id, index) => id !== current[index])
}

/**
 * Applies a proposed order while keeping locked pages at their current positions. Unlocked pages fill the
 * remaining slots in the proposed relative order.
 */
export function reconcileOrder(current: { id: string; locked: boolean }[], proposal: OrderProposalEntry[]): string[] {
  const proposed = [...proposal].sort((a, b) => a.position - b.position).map((entry) => entry.pageId)
  const known = new Set(current.map((page) => page.id))
  const queue = proposed.filter((id) => known.has(id) && !current.find((page) => page.id === id)?.locked)
  // Pages absent from the proposal keep their relative order at the end of the queue.
  for (const page of current) if (!page.locked && !queue.includes(page.id)) queue.push(page.id)
  return current.map((page) => (page.locked ? page.id : (queue.shift() as string)))
}

/** Pages the user should look at: low confidence, or moved far from where they were. */
export function flagUncertainPages(current: string[], proposal: OrderProposalEntry[]): Set<string> {
  const flagged = new Set<string>()
  for (const entry of proposal) {
    const from = current.indexOf(entry.pageId)
    if (entry.confidence === 'low' || (from !== -1 && Math.abs(from - entry.position) >= 2)) flagged.add(entry.pageId)
  }
  return flagged
}
