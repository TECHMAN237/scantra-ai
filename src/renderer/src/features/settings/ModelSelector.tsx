import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Info, Sparkles } from 'lucide-react'
import type { AIModelInfo, ProviderId } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { PROVIDER_LABELS, useFreeRegistry } from '@/lib/queries'
import { Spinner } from '@/components/ui/primitives'
import { ModelRow, sourceLabel } from './ModelRow'

/**
 * Wording for providers without any verified free API model. Kept identical to the main process
 * (`NO_FREE_MODEL_NOTES` / `NO_FREE_MODEL_SOURCES` in the AI infrastructure), which the renderer may not import.
 */
const NO_FREE_MODEL_MESSAGE = 'No verified free API model is currently available for this provider and task.'
const NO_FREE_MODEL_NOTES: Record<ProviderId, string | null> = {
  gemini: null,
  openai:
    'OpenAI bills every GPT model per token (verified on developers.openai.com/api/docs/pricing and ' +
    '/api/docs/guides/rate-limits, 2026-11-18). Turn Free Mode off to use OpenAI at your own cost.'
}
const NO_FREE_MODEL_SOURCES: Record<ProviderId, string[]> = {
  gemini: [],
  openai: ['https://developers.openai.com/api/docs/pricing', 'https://developers.openai.com/api/docs/guides/rate-limits']
}

function NoFreeModelNotice({ provider }: { provider: ProviderId }) {
  const note = NO_FREE_MODEL_NOTES[provider]
  const sources = NO_FREE_MODEL_SOURCES[provider]
  return (
    <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5 text-[13px]">
      <Info className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="space-y-1">
        <p className="font-medium text-foreground">{NO_FREE_MODEL_MESSAGE}</p>
        {note && <p className="text-muted-foreground">{note}</p>}
        {sources.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
            <span>Sources:</span>
            {sources.map((url) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                {sourceLabel(url)}
                <ExternalLink className="size-2.5" />
              </a>
            ))}
          </p>
        )}
      </div>
    </div>
  )
}

function Loading({ text }: { text: string }) {
  return (
    <div className="flex h-9 items-center gap-2 text-[13px] text-muted-foreground">
      <Spinner />
      {text}
    </div>
  )
}

function InlineError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <p className="rounded-lg bg-destructive-soft px-3 py-2 text-[13px] text-destructive">
      {text}{' '}
      <button type="button" className="font-medium underline" onClick={onRetry}>
        Try again
      </button>
    </p>
  )
}

/**
 * Model rows for one provider. Verified free models come from `ai.models` (or the registry when discovery fails),
 * weakest to strongest; unverified discovered models follow only while Free Mode is off.
 */
export function ModelSelector({
  provider,
  hasKey,
  selectedModel,
  freeMode,
  autoSelect,
  disabled,
  onSelect
}: {
  provider: ProviderId
  hasKey: boolean
  selectedModel: string | null
  freeMode: boolean
  autoSelect: boolean
  disabled: boolean
  onSelect: (modelId: string) => void
}) {
  const label = PROVIDER_LABELS[provider]
  const registry = useFreeRegistry(provider)
  const models = useQuery({
    queryKey: ['settings', 'models', provider],
    queryFn: () => api('ai.models', { provider }),
    enabled: hasKey
  })

  if (registry.isLoading) return <Loading text="Loading the verified free-model registry…" />
  if (registry.error) {
    return <InlineError text={`The free-model registry could not be loaded. ${errorMessage(registry.error)}`} onRetry={() => void registry.refetch()} />
  }
  if (hasKey && models.isLoading) return <Loading text="Loading models…" />

  const registryRows: AIModelInfo[] = (registry.data ?? []).map((entry) => ({ id: entry.id, label: entry.label, registry: entry }))
  const registryEmpty = registryRows.length === 0

  // Without a key only the registry is known; with a key the live list is used, falling back to the registry on error.
  let rows: AIModelInfo[] = hasKey && models.data ? models.data : registryRows
  if (freeMode) rows = rows.filter((row) => !row.unverified)

  const selectedKnown = selectedModel !== null && rows.some((row) => row.id === selectedModel)

  return (
    <div className="space-y-2">
      {models.error && (
        <InlineError
          text={`The model list could not be loaded from ${label}; showing the verified free models instead. ${errorMessage(models.error)}`}
          onRetry={() => void models.refetch()}
        />
      )}

      {registryEmpty && <NoFreeModelNotice provider={provider} />}

      {autoSelect && !registryEmpty && (
        <p className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2 text-[12px] text-accent-foreground">
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          Auto-select is on: the best verified free model is chosen for each task; your selection is used only when auto-select is off.
        </p>
      )}

      {selectedModel && !selectedKnown && (
        <p className="text-xs text-muted-foreground">
          Current model: <span className="font-mono text-foreground">{selectedModel}</span> (not in this list).
        </p>
      )}

      {rows.length > 0 && (
        <ul role="radiogroup" aria-label={`${label} model`} className="space-y-1.5">
          {rows.map((model) => (
            <ModelRow key={model.id} model={model} provider={provider} selected={model.id === selectedModel} disabled={disabled} onSelect={onSelect} />
          ))}
        </ul>
      )}

      {rows.length === 0 && !registryEmpty && <p className="text-xs text-muted-foreground">No model is available for {label} right now.</p>}
      {registryEmpty && !freeMode && hasKey && rows.length === 0 && !models.error && (
        <p className="text-xs text-muted-foreground">No models were discovered for this account. Test the connection to check the key.</p>
      )}
    </div>
  )
}
