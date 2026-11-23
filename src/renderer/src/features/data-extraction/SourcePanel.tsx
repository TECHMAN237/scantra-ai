import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { FileText, X } from 'lucide-react'
import type { FormDocument } from '@shared/types'
import { Button, Spinner } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { FormPageViewer } from './FormPageViewer'

const MIN_WIDTH = 280
const maxWidth = () => Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.55))
const clamp = (width: number) => Math.min(maxWidth(), Math.max(MIN_WIDTH, width))

/** Side panel showing the source form of a record next to the table. Drag its left edge to resize it. */
export function SourcePanel({
  recordNumber,
  form,
  loading,
  onClose
}: {
  recordNumber: number | undefined
  /** The source form, or undefined when it is not available (still loading, or deleted). */
  form: FormDocument | undefined
  loading: boolean
  onClose: () => void
}) {
  const [width, setWidth] = useState(() => clamp(400))
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { startX: event.clientX, startWidth: width }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setWidth(clamp(drag.current.startWidth + drag.current.startX - event.clientX))
  }
  const endDrag = () => {
    drag.current = null
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') setWidth((current) => clamp(current + 24))
    else if (event.key === 'ArrowRight') setWidth((current) => clamp(current - 24))
  }

  return (
    <aside className="relative flex min-h-0 shrink-0 flex-col border-l border-border bg-card" style={{ width }} aria-label="Source form">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the source panel"
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={maxWidth()}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        className="group absolute inset-y-0 -left-1 z-30 flex w-2 cursor-col-resize touch-none justify-center"
      >
        <div className="h-full w-px bg-transparent transition-colors group-hover:bg-primary group-focus-visible:bg-primary group-active:bg-primary" />
      </div>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <FileText className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-foreground" title={form?.originalFileName}>
            {form?.originalFileName ?? 'Source form'}
          </p>
          {recordNumber !== undefined && <p className="text-xs text-muted-foreground">Source of record {recordNumber}</p>}
        </div>
        <Tooltip label="Close">
          <Button variant="ghost" size="icon-sm" aria-label="Close the source panel" onClick={onClose}>
            <X />
          </Button>
        </Tooltip>
      </div>
      {form ? (
        <FormPageViewer form={form} className="min-h-0 flex-1" />
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-muted-foreground">
          {loading ? <Spinner /> : 'The source form of this record is no longer available.'}
        </div>
      )}
    </aside>
  )
}
