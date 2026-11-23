import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import type { ContentCheck, DocumentPage } from '@shared/types'
import { plural } from '@/lib/utils'
import { Badge, Skeleton } from '@/components/ui/primitives'
import { CHECK_LABELS } from './ReviewWarnings'
import type { StepId } from './DocumentWorkspace'

const ORDER: ContentCheck['kind'][] = ['replacement_char', 'control_char', 'invalid_math', 'invalid_diagram', 'review_marker', 'ai_suggestion', 'empty_page']

const GROUP_LABELS: Record<ContentCheck['kind'], string> = {
  replacement_char: 'Replacement characters',
  control_char: 'Control characters',
  invalid_math: 'Invalid math',
  invalid_diagram: 'Unusable diagrams',
  review_marker: 'Uncertain passages',
  ai_suggestion: 'AI-suggested blocks',
  empty_page: 'Empty pages'
}

/** Pre-export checks grouped by kind, each with links to the affected pages. Generation stays allowed. */
export function ExportChecks({ checks, pages, loading, onNavigate }: { checks: ContentCheck[]; pages: DocumentPage[]; loading: boolean; onNavigate: (step: StepId, pageId?: string) => void }) {
  if (loading) return <Skeleton className="h-16 w-full" />
  const pageNumber = (pageId: string | null) => (pageId ? pages.findIndex((page) => page.id === pageId) + 1 : 0)
  const groups = ORDER.map((kind) => ({ kind, items: checks.filter((check) => check.kind === kind) })).filter((group) => group.items.length > 0)

  if (groups.length === 0) {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-xs text-success">
        <CheckCircle2 className="size-4 shrink-0" /> No issue found in the content.
      </p>
    )
  }
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-xs text-warning">
        <AlertTriangle className="size-3.5 shrink-0" /> {plural(checks.length, 'issue')} found. You can still generate the document; the issues appear in it as they are.
      </p>
      {groups.map((group) => {
        const pageIds = [...new Set(group.items.map((item) => item.pageId).filter((id): id is string => !!id))]
        return (
          <details key={group.kind} className="rounded-lg border border-border bg-card">
            <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[13px] text-foreground">
              <span className="font-medium">{GROUP_LABELS[group.kind]}</span>
              <Badge tone={group.kind === 'ai_suggestion' ? 'danger' : 'warning'}>{group.items.length}</Badge>
              <span className="ml-auto flex flex-wrap gap-1">
                {pageIds.slice(0, 8).map((pageId) => (
                  <button
                    key={pageId}
                    className="rounded bg-muted px-1.5 text-[11px] text-foreground hover:bg-accent hover:text-accent-foreground"
                    onClick={(event) => {
                      event.preventDefault()
                      onNavigate('review', pageId)
                    }}
                  >
                    p.{pageNumber(pageId)}
                  </button>
                ))}
                {pageIds.length > 8 && <span className="text-[11px] text-muted-foreground">+{pageIds.length - 8}</span>}
              </span>
            </summary>
            <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {group.items.slice(0, 30).map((item, index) => (
                <li key={index} className="flex items-start gap-2">
                  {item.pageId ? (
                    <button className="shrink-0 font-medium text-primary hover:underline" onClick={() => onNavigate('review', item.pageId ?? undefined)}>
                      Page {pageNumber(item.pageId)}
                    </button>
                  ) : (
                    <span className="shrink-0 font-medium">Document</span>
                  )}
                  <span className="min-w-0">
                    {item.message}
                    {item.snippet && <code className="ml-1 rounded bg-muted px-1 font-mono text-[11px] break-all">{item.snippet}</code>}
                  </span>
                </li>
              ))}
              {group.items.length > 30 && <li>+ {group.items.length - 30} more ({CHECK_LABELS[group.kind].toLowerCase()})</li>}
            </ul>
          </details>
        )
      })}
    </div>
  )
}
