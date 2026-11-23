import { AlertOctagon, AlertTriangle } from 'lucide-react'
import type { ContentCheck, DocumentPage, GapAlert } from '@shared/types'
import { plural } from '@/lib/utils'
import { describeGapPosition } from './order-utils'
import type { StepId } from './DocumentWorkspace'

export const CHECK_LABELS: Record<ContentCheck['kind'], string> = {
  replacement_char: 'Replacement character (�)',
  control_char: 'Control character',
  invalid_math: 'Invalid math',
  invalid_diagram: 'Unusable diagram',
  review_marker: 'Uncertain passage',
  ai_suggestion: 'AI-suggested block',
  empty_page: 'Empty page'
}

/** Compact strip above the editor: uncertain markers, content checks for this page, and gap alerts touching it. */
export function ReviewWarnings({
  markers,
  checks,
  gaps,
  pages,
  onNavigate
}: {
  markers: number
  checks: ContentCheck[]
  gaps: GapAlert[]
  pages: DocumentPage[]
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const technical = checks.filter((check) => check.kind !== 'review_marker')
  if (markers === 0 && technical.length === 0 && gaps.length === 0) return null
  return (
    <div className="shrink-0 divide-y divide-border border-b border-border text-xs">
      {gaps.map((gap) => (
        <div key={gap.id} className={gap.severity === 'likely' ? 'flex items-center gap-2 bg-destructive-soft px-4 py-1.5 text-destructive' : 'flex items-center gap-2 bg-warning-soft px-4 py-1.5 text-warning'}>
          <AlertOctagon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            Possible missing content {describeGapPosition(gap, pages).label}: {gap.description}
          </span>
          <button className="shrink-0 font-medium underline" onClick={() => onNavigate('order')}>
            Open gap alerts
          </button>
        </div>
      ))}
      {markers > 0 && (
        <div className="flex items-center gap-2 bg-warning-soft px-4 py-1.5 text-warning">
          <AlertTriangle className="size-3.5 shrink-0" />
          {plural(markers, 'passage')} flagged by the AI as uncertain — highlighted in the text. Check them against the source, then remove the [[…]] markers.
        </div>
      )}
      {technical.length > 0 && (
        <ul className="space-y-0.5 bg-card px-4 py-1.5 text-muted-foreground">
          {technical.slice(0, 4).map((check, index) => (
            <li key={index} className="flex items-center gap-2">
              <AlertTriangle className="size-3.5 shrink-0 text-warning" />
              <span className="font-medium text-foreground">{CHECK_LABELS[check.kind]}:</span>
              <span className="truncate">{check.message}</span>
              {check.snippet && <code className="truncate rounded bg-muted px-1 font-mono text-[11px]">{check.snippet}</code>}
            </li>
          ))}
          {technical.length > 4 && <li>+ {technical.length - 4} more</li>}
        </ul>
      )}
    </div>
  )
}
