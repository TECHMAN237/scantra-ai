import { AppError } from '@shared/errors'
import { UNCLEAR_MARKER } from '@shared/constants'

/**
 * Validates and normalises the Markdown returned by the AI for one page.
 * Throws INVALID_AI_OUTPUT when the response is unusable.
 */
export function normalizeNotesOutput(raw: string): string {
  if (typeof raw !== 'string') throw new AppError('INVALID_AI_OUTPUT')
  let text = raw.replace(/\r\n?/g, '\n').trim()

  // Models sometimes wrap the whole answer in a code fence despite instructions. A page that is only a redrawn
  // diagram is a single ```svg block, which must be kept.
  const fenced = text.match(/^```(?!svg\b)[a-zA-Z]*\n([\s\S]*?)\n?```$/)
  if (fenced) text = fenced[1].trim()

  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')

  if (!text) throw new AppError('INVALID_AI_OUTPUT', 'The AI returned an empty result for this page.')
  return text
}

export interface ReviewMarker {
  kind: 'unclear' | 'review'
  text: string
}

/** Lists the passages the AI flagged as uncertain so the reviewer can find them. */
export function findReviewMarkers(content: string): ReviewMarker[] {
  const markers: ReviewMarker[] = []
  for (const match of content.matchAll(UNCLEAR_MARKER)) {
    markers.push({ kind: match[1] as ReviewMarker['kind'], text: match[2].trim() })
  }
  return markers
}

/** Joins page contents, in page order, into the full document Markdown. */
export function composeDocument(pages: { content: string | null }[]): string {
  return pages
    .map((page) => (page.content ?? '').trim())
    .filter((content) => content.length > 0)
    .join('\n\n')
}

/**
 * Computes the new order after inserting freshly imported pages at a given index.
 * Existing pages keep their relative order.
 */
export function insertIntoOrder(existing: string[], inserted: string[], index: number | undefined): string[] {
  const at = index === undefined ? existing.length : Math.max(0, Math.min(index, existing.length))
  return [...existing.slice(0, at), ...inserted, ...existing.slice(at)]
}

/** A reorder request is valid only when it is a permutation of the current pages. */
export function isPermutation(current: string[], proposed: string[]): boolean {
  if (current.length !== proposed.length) return false
  const set = new Set(current)
  if (new Set(proposed).size !== proposed.length) return false
  return proposed.every((id) => set.has(id))
}

/** Hamming distance between two 64-bit perceptual hashes encoded as 16 hex characters. */
export function hashDistance(a: string, b: string): number {
  if (a.length !== b.length) return Number.MAX_SAFE_INTEGER
  let distance = 0
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (x) {
      distance += x & 1
      x >>= 1
    }
  }
  return distance
}

export const SIMILAR_HASH_THRESHOLD = 4

export interface Fingerprint {
  id: string
  sha256: string
  phash: string
}

/** Finds an earlier item that is byte-identical or visually near-identical. */
export function findDuplicate(
  candidate: Omit<Fingerprint, 'id'>,
  existing: Fingerprint[]
): { id: string; kind: 'exact' | 'similar' } | null {
  const exact = existing.find((item) => item.sha256 === candidate.sha256)
  if (exact) return { id: exact.id, kind: 'exact' }
  const similar = existing.find((item) => hashDistance(item.phash, candidate.phash) <= SIMILAR_HASH_THRESHOLD)
  return similar ? { id: similar.id, kind: 'similar' } : null
}
