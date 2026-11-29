import type { ReactNode } from 'react'
import { AlertTriangle, FileText, ScanLine } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/primitives'

/**
 * The single processing view of a document transformation: Scantra AI branding, the document name, one animated
 * indicator, one global progress bar with its percentage, and the message of the current backend stage.
 * No per-page progress is ever shown here.
 */
export function TransformPanel({
  documentName,
  value,
  message,
  state = 'running',
  children
}: {
  documentName: string
  /** 0 to 1. */
  value: number
  message: string
  state?: 'running' | 'stopped'
  children?: ReactNode
}) {
  const clamped = Math.max(0, Math.min(1, value))
  const percent = Math.floor(clamped * 100)
  const stopped = state === 'stopped'
  return (
    <Card className="overflow-hidden" aria-live="polite">
      <div className="flex flex-col items-center px-8 pt-9 pb-8 text-center">
        <div className="relative mb-5 flex size-16 items-center justify-center">
          {!stopped && <span className="absolute inset-0 animate-spin rounded-full border-2 border-primary/15 border-t-primary [animation-duration:1.4s]" aria-hidden />}
          <span className={cn('flex size-11 items-center justify-center rounded-xl text-white shadow-sm', stopped ? 'bg-destructive' : 'bg-primary')}>
            {stopped ? <AlertTriangle className="size-5" /> : <ScanLine className="size-5" />}
          </span>
        </div>
        <p className="text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">Scantra AI</p>
        <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-foreground">{stopped ? 'Transformation stopped' : 'Transforming your document'}</h2>
        <p className="mt-2 flex max-w-full items-center gap-1.5 text-[13px] font-medium text-foreground">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{documentName}</span>
        </p>
        <p className="mt-2 max-w-md text-[13px] text-muted-foreground">
          Analyzing handwriting, reconstructing content, verifying explanations and generating your PDF.
        </p>

        <div className="mt-7 w-full max-w-md">
          <div className="flex items-end justify-between gap-4">
            <p key={message} className={cn('min-w-0 text-left text-[13px] animate-fade-in', stopped ? 'text-destructive' : 'text-foreground')}>
              {message}
            </p>
            <span className={cn('shrink-0 text-3xl font-semibold tracking-tight tabular-nums', stopped ? 'text-destructive' : 'text-foreground')}>{percent}%</span>
          </div>
          <div
            className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Document transformation progress"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={cn('relative h-full overflow-hidden rounded-full transition-[width] duration-700 ease-out', stopped ? 'bg-destructive' : 'bg-primary')}
              style={{ width: `${clamped * 100}%` }}
            >
              {!stopped && <span className="absolute inset-0 animate-[shimmer_1.8s_linear_infinite] bg-gradient-to-r from-transparent via-white/30 to-transparent" aria-hidden />}
            </div>
          </div>
        </div>
        {children && <div className="mt-7 flex flex-wrap items-center justify-center gap-2">{children}</div>}
      </div>
    </Card>
  )
}
