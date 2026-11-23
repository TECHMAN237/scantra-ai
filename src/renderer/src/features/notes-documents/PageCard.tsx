import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Copy, Images, Lock, LockOpen, X } from 'lucide-react'
import type { DocumentPage } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { cn, plural } from '@/lib/utils'
import { Badge, Button } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { ItemStatusBadge } from '@/components/status'
import { PageThumbnail } from './PageRail'

/** Toggles whether a page keeps its position when a proposed order is applied. */
export function LockToggle({ page, size = 'icon-sm' }: { page: DocumentPage; size?: 'icon-sm' | 'icon' }) {
  const toggle = () => api('notes.setPageLock', { pageId: page.id, locked: !page.positionLocked }).catch(notifyError)
  return (
    <Tooltip label={page.positionLocked ? 'Position locked — click to unlock' : 'Lock this page at its current position'}>
      <Button
        variant={page.positionLocked ? 'subtle' : 'ghost'}
        size={size}
        aria-label={page.positionLocked ? 'Unlock page position' : 'Lock page position'}
        aria-pressed={page.positionLocked}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          void toggle()
        }}
      >
        {page.positionLocked ? <Lock /> : <LockOpen />}
      </Button>
    </Tooltip>
  )
}

/** Sortable thumbnail card used in the Pages grid. */
export function SortablePage({ page, index, selected, onSelect }: { page: DocumentPage; index: number; selected: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={onSelect}
      className={cn(
        'group relative cursor-grab rounded-lg border bg-card p-1.5 transition-shadow select-none active:cursor-grabbing',
        selected ? 'border-primary ring-2 ring-primary/25' : 'border-border hover:border-input',
        isDragging && 'z-10 opacity-80 shadow-xl'
      )}
    >
      <div className="relative aspect-[3/4] overflow-hidden rounded-md bg-white">
        <PageThumbnail page={page} />
        <span className="absolute top-1 left-1 rounded bg-black/65 px-1.5 text-[11px] leading-5 font-medium text-white tabular-nums">{index + 1}</span>
        {page.duplicateKind && (
          <span className="absolute top-1 right-1">
            <Badge tone="warning" title={page.duplicateKind === 'exact' ? 'Identical to another page' : 'Very similar to another page'}>
              <Copy /> Duplicate?
            </Badge>
          </span>
        )}
        <span className="absolute right-0.5 bottom-0.5 rounded-md bg-card/90">
          <LockToggle page={page} />
        </span>
      </div>
      <div className="mt-1.5 px-0.5">
        {page.analysis ? (
          <p className="truncate text-[11px] text-foreground" title={page.analysis.topic}>
            {page.analysis.topic}
            {page.analysis.detectedPageNumber !== null && <span className="text-muted-foreground"> · p.{page.analysis.detectedPageNumber}</span>}
          </p>
        ) : (
          <p className="truncate text-[11px] text-muted-foreground" title={page.originalFileName}>
            {page.originalFileName}
          </p>
        )}
      </div>
      <div className="mt-1 px-0.5">
        <ItemStatusBadge status={page.status} />
      </div>
    </div>
  )
}

export function RejectedList({ rejected, onDismiss }: { rejected: { name: string; reason: string }[]; onDismiss: () => void }) {
  if (!rejected.length) return null
  return (
    <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-[13px] text-destructive">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          <Images className="mr-1.5 inline size-4" />
          {plural(rejected.length, 'file')} could not be imported
        </span>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </div>
      <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">
        {rejected.map((item, index) => (
          <li key={index} className="truncate">
            <span className="font-medium">{item.name}</span> — {item.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}
