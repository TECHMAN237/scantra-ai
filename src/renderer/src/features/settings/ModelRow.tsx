import { useState } from 'react'
import { BadgeCheck, Check, ChevronDown, ChevronRight, ExternalLink, TriangleAlert } from 'lucide-react'
import type { AIModelInfo, ModelStatus, ModelTier, ProviderId } from '@shared/types'
import { PROVIDER_LABELS } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Badge, type BadgeTone } from '@/components/ui/primitives'

const TIER: Record<ModelTier, { label: string; tone: BadgeTone }> = {
  basic: { label: 'Basic', tone: 'neutral' },
  standard: { label: 'Standard', tone: 'neutral' },
  advanced: { label: 'Advanced', tone: 'primary' },
  best_free: { label: 'Best free available', tone: 'success' }
}

const STATUS: Record<ModelStatus, { label: string; tone: BadgeTone }> = {
  stable: { label: 'Stable', tone: 'success' },
  preview: { label: 'Preview', tone: 'primary' },
  deprecated: { label: 'Deprecated', tone: 'warning' },
  legacy: { label: 'Legacy', tone: 'neutral' }
}

/** "1M context", "128K context". */
export function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M context`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K context`
  return `${tokens} tokens context`
}

/** Shortens a URL to its host and path for display. */
export function sourceLabel(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname.replace(/\/$/, '')}`
  } catch {
    return url
  }
}

function Chip({ children }: { children: string }) {
  return <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{children}</span>
}

/** One selectable model with its verified free status, capabilities and sources. */
export function ModelRow({
  model,
  provider,
  selected,
  disabled,
  onSelect
}: {
  model: AIModelInfo
  provider: ProviderId
  selected: boolean
  disabled: boolean
  onSelect: (modelId: string) => void
}) {
  const [showLimits, setShowLimits] = useState(false)
  const entry = model.registry
  const chips = entry
    ? [
        entry.vision ? 'Vision' : null,
        entry.imageInput ? 'Image input' : null,
        entry.pdfInput ? 'PDF input' : null,
        entry.structuredOutput ? 'Structured output' : null,
        entry.contextTokens ? formatContext(entry.contextTokens) : null
      ].filter((chip): chip is string => chip !== null)
    : []

  return (
    <li className={cn('rounded-lg border transition-colors', selected ? 'border-primary bg-accent/40' : 'border-border bg-card')}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={disabled}
        onClick={() => !selected && onSelect(model.id)}
        className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-primary/15 focus-visible:outline-none disabled:opacity-60"
      >
        <span
          className={cn(
            'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
            selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card'
          )}
          aria-hidden
        >
          {selected && <Check className="size-3" strokeWidth={3} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-medium text-foreground">{model.label}</span>
            <span className="font-mono text-[11px] text-muted-foreground">{model.id}</span>
            <span className="text-[11px] text-muted-foreground">· {PROVIDER_LABELS[provider]}</span>
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {entry ? (
              <>
                <Badge tone={TIER[entry.tier].tone}>{TIER[entry.tier].label}</Badge>
                <Badge tone={STATUS[entry.status].tone}>{STATUS[entry.status].label}</Badge>
                <Badge tone="success">
                  <BadgeCheck />
                  Free tier — verified {entry.verifiedAt}
                </Badge>
              </>
            ) : (
              <Badge tone="warning">
                <TriangleAlert />
                Not verified as free — may be billed
              </Badge>
            )}
          </span>
        </span>
      </button>

      {entry && (
        <div className="space-y-1.5 px-3 pb-2.5 pl-10">
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {chips.map((chip) => (
                <Chip key={chip}>{chip}</Chip>
              ))}
            </div>
          )}
          {entry.limitations && (
            <div>
              <button
                type="button"
                onClick={() => setShowLimits((value) => !value)}
                aria-expanded={showLimits}
                className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                {showLimits ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                Limitations
              </button>
              {showLimits && <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{entry.limitations}</p>}
            </div>
          )}
          {entry.sources.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <span>Sources:</span>
              {entry.sources.map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                  {sourceLabel(url)}
                  <ExternalLink className="size-2.5" />
                </a>
              ))}
            </p>
          )}
        </div>
      )}
    </li>
  )
}
