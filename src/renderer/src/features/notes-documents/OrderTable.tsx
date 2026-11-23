import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AlertTriangle, GripVertical } from 'lucide-react'
import type { Confidence, DocumentPage, OrderProposalEntry } from '@shared/types'
import { cn } from '@/lib/utils'
import { Badge, type BadgeTone } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { LockToggle } from './PageCard'
import { PageThumbnail } from './PageRail'

const CONFIDENCE_TONE: Record<Confidence, BadgeTone> = { high: 'success', medium: 'warning', low: 'danger' }

export function ConfidenceBadge({ confidence }: { confidence: Confidence }) {
  return <Badge tone={CONFIDENCE_TONE[confidence]}>{confidence === 'high' ? 'High' : confidence === 'medium' ? 'Medium' : 'Low'} confidence</Badge>
}

export interface OrderRowData {
  page: DocumentPage
  importIndex: number
  currentPosition: number
  proposal: OrderProposalEntry | null
  uncertain: boolean
}

function OrderRow({ row, draggable }: { row: OrderRowData; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: row.page.id, disabled: !draggable })
  const { page, proposal } = row
  const moved = proposal !== null && proposal.position !== row.currentPosition
  return (
    <tr
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('border-b border-border text-[13px]', row.uncertain ? 'bg-warning-soft/60' : 'bg-card', isDragging && 'relative z-10 opacity-90 shadow-xl')}
    >
      <td className="w-8 px-1 py-1.5 align-middle">
        {draggable && (
          <button ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Drag page ${row.currentPosition + 1}`} className="cursor-grab rounded p-1 text-muted-foreground hover:bg-muted active:cursor-grabbing">
            <GripVertical className="size-4" />
          </button>
        )}
      </td>
      <td className="w-12 px-1 py-1.5">
        <div className="h-14 w-10 overflow-hidden rounded border border-border bg-white">
          <PageThumbnail page={page} />
        </div>
      </td>
      <td className="px-2 py-1.5 text-center text-muted-foreground tabular-nums">#{row.importIndex + 1}</td>
      <td className="px-2 py-1.5 text-center font-medium text-foreground tabular-nums">{row.currentPosition + 1}</td>
      <td className="px-2 py-1.5 text-center tabular-nums">
        {proposal ? (
          <span className={cn('inline-flex items-center gap-1 font-medium', moved ? 'text-primary' : 'text-muted-foreground')}>
            {proposal.position + 1}
            {row.uncertain && (
              <Tooltip label="Check this page: low confidence or moved far from its current position">
                <AlertTriangle className="size-3.5 text-warning" />
              </Tooltip>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className="max-w-56 px-2 py-1.5">
        {page.analysis ? (
          <span className="line-clamp-2 text-foreground" title={page.analysis.topic}>
            {page.analysis.topic}
          </span>
        ) : (
          <span className="text-muted-foreground">Not analysed</span>
        )}
      </td>
      <td className="px-2 py-1.5 text-center text-muted-foreground tabular-nums">{page.analysis?.detectedPageNumber ?? '—'}</td>
      <td className="px-2 py-1.5">{proposal ? <ConfidenceBadge confidence={proposal.confidence} /> : null}</td>
      <td className="max-w-72 px-2 py-1.5 text-xs text-muted-foreground">
        <span className="line-clamp-2" title={proposal?.reason}>
          {proposal?.reason || ''}
        </span>
      </td>
      <td className="w-10 px-1 py-1.5 text-right">
        <LockToggle page={page} />
      </td>
    </tr>
  )
}

/**
 * Current order of the pages next to the order the analysis proposes. Rows can be dragged to reorder by hand;
 * the order is saved immediately. The AI never reorders pages without the explicit "Apply" action.
 */
export function OrderTable({ rows, draggable, onReorder }: { rows: OrderRowData[]; draggable: boolean; onReorder: (pageIds: string[]) => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const ids = rows.map((row) => row.page.id)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr className="bg-muted/60 text-left text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                <th className="px-1 py-2" />
                <th className="px-1 py-2">Page</th>
                <th className="px-2 py-2 text-center">Imported</th>
                <th className="px-2 py-2 text-center">Current</th>
                <th className="px-2 py-2 text-center">Suggested</th>
                <th className="px-2 py-2">Topic</th>
                <th className="px-2 py-2 text-center">Page no.</th>
                <th className="px-2 py-2">Confidence</th>
                <th className="px-2 py-2">Reason</th>
                <th className="px-1 py-2 text-right">Lock</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <OrderRow key={row.page.id} row={row} draggable={draggable} />
              ))}
            </tbody>
          </table>
        </SortableContext>
      </DndContext>
    </div>
  )
}
