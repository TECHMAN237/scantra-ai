import { useEffect, useRef } from 'react'
import type { DocumentPage } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { cn } from '@/lib/utils'

const STATUS_DOT: Record<DocumentPage['status'], string> = {
  imported: 'bg-muted-foreground/40',
  queued: 'bg-primary/60',
  processing: 'bg-primary animate-pulse',
  processed: 'bg-success',
  failed: 'bg-destructive'
}

export function PageThumbnail({ page, className }: { page: DocumentPage; className?: string }) {
  return (
    <img
      src={mediaUrl('page-thumb', page.id, page.updatedAt)}
      alt=""
      loading="lazy"
      className={cn('size-full object-contain transition-transform', className)}
      style={{ transform: `rotate(${page.rotation}deg)${page.rotation % 180 ? ' scale(0.74)' : ''}` }}
    />
  )
}

/** Narrow vertical strip of page thumbnails used to move between pages in the processing and review steps. */
export function PageRail({ pages, selectedId, onSelect }: { pages: DocumentPage[]; selectedId: string | null; onSelect: (pageId: string) => void }) {
  const selectedRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  return (
    <div className="flex w-[76px] shrink-0 flex-col gap-2 overflow-y-auto border-r border-border bg-card px-2 py-3" role="listbox" aria-label="Pages">
      {pages.map((page, index) => {
        const selected = page.id === selectedId
        return (
          <button
            key={page.id}
            ref={selected ? selectedRef : undefined}
            role="option"
            aria-selected={selected}
            onClick={() => onSelect(page.id)}
            title={`Page ${index + 1} — ${page.originalFileName}`}
            className={cn(
              'relative aspect-[3/4] w-full shrink-0 overflow-hidden rounded-md border bg-white transition-shadow',
              selected ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-input'
            )}
          >
            <PageThumbnail page={page} />
            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[10px] leading-4 text-white tabular-nums">{index + 1}</span>
            <span className={cn('absolute top-1 right-1 size-2 rounded-full ring-2 ring-white', STATUS_DOT[page.status])} />
          </button>
        )
      })}
    </div>
  )
}
