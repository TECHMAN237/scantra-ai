import type { DocumentPage, GapAlert, OrderProposalEntry } from '@shared/types'

/**
 * Renderer-side copies of the pure ordering helpers. `@core/notes/ordering` also exports hashing helpers that
 * import `node:crypto`, which cannot be bundled for the renderer, so the two functions needed here are mirrored.
 */

/** True when the proposal would change the current order. */
export function proposalDiffers(current: string[], proposal: OrderProposalEntry[]): boolean {
  const proposed = [...proposal].sort((a, b) => a.position - b.position).map((entry) => entry.pageId)
  return proposed.length !== current.length || proposed.some((id, index) => id !== current[index])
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

/** Pages in the order the analysis proposes; pages missing from the proposal are appended in their current order. */
export function proposedSequence(pages: DocumentPage[], proposal: OrderProposalEntry[]): DocumentPage[] {
  const byId = new Map(pages.map((page) => [page.id, page]))
  const ordered = [...proposal]
    .sort((a, b) => a.position - b.position)
    .map((entry) => byId.get(entry.pageId))
    .filter((page): page is DocumentPage => !!page)
  const seen = new Set(ordered.map((page) => page.id))
  return [...ordered, ...pages.filter((page) => !seen.has(page.id))]
}

/** Human description of where a gap sits: "between pages 2 and 3", "before the first page", "after the last page". */
export function describeGapPosition(gap: GapAlert, pages: DocumentPage[]): { label: string; after: number | null; before: number | null } {
  const after = gap.afterPageId ? pages.findIndex((page) => page.id === gap.afterPageId) : -1
  const before = gap.beforePageId ? pages.findIndex((page) => page.id === gap.beforePageId) : -1
  const afterNumber = after === -1 ? null : after + 1
  const beforeNumber = before === -1 ? null : before + 1
  if (afterNumber !== null && beforeNumber !== null) return { label: `between pages ${afterNumber} and ${beforeNumber}`, after: afterNumber, before: beforeNumber }
  if (afterNumber !== null) return { label: `after page ${afterNumber}`, after: afterNumber, before: null }
  if (beforeNumber !== null) return { label: `before page ${beforeNumber}`, after: null, before: beforeNumber }
  return { label: gap.afterPageId === null && gap.beforePageId !== null ? 'before the first page' : 'after the last page', after: null, before: null }
}

/** 0-based position at which a page filling this gap should be inserted. */
export function gapInsertIndex(gap: GapAlert, pages: DocumentPage[]): number {
  const after = gap.afterPageId ? pages.findIndex((page) => page.id === gap.afterPageId) : -1
  if (after !== -1) return after + 1
  if (gap.afterPageId === null) return 0
  const before = gap.beforePageId ? pages.findIndex((page) => page.id === gap.beforePageId) : -1
  return before === -1 ? pages.length : before
}

/** Open gaps that sit directly before or after the given page. */
export const gapsTouchingPage = (gaps: GapAlert[], pageId: string): GapAlert[] =>
  gaps.filter((gap) => gap.status === 'open' && (gap.afterPageId === pageId || gap.beforePageId === pageId))
