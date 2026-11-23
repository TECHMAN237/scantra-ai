import type { ReactNode } from 'react'
import { AlertTriangle, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, Progress } from '@/components/ui/primitives'

/** Large percentage with a bar, the current step and its detail. Used for the whole conversion, import included. */
export function ProgressPanel({
  value,
  title,
  detail,
  state = 'running',
  children
}: {
  /** Between 0 and 1. */
  value: number
  title: ReactNode
  detail?: ReactNode
  state?: 'running' | 'done' | 'failed'
  children?: ReactNode
}) {
  const percent = Math.floor(Math.max(0, Math.min(1, value)) * 100)
  const Icon = state === 'done' ? Check : state === 'failed' ? AlertTriangle : Loader2
  return (
    <Card className="p-6" aria-live="polite">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className={cn('flex items-center gap-2 text-sm font-medium', state === 'failed' ? 'text-destructive' : 'text-foreground')}>
            <Icon className={cn('size-4 shrink-0', state === 'running' && 'animate-spin text-primary', state === 'done' && 'text-success')} />
            <span className="truncate">{title}</span>
          </p>
          {detail && <p className="mt-1 text-[13px] text-muted-foreground">{detail}</p>}
        </div>
        <span className={cn('text-4xl font-semibold tracking-tight tabular-nums', state === 'failed' ? 'text-destructive' : 'text-foreground')}>{percent}%</span>
      </div>
      <Progress value={value} tone={state === 'done' ? 'success' : 'primary'} className="mt-4 h-2.5" />
      {children && <div className="mt-5">{children}</div>}
    </Card>
  )
}
