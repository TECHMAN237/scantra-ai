import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { FreeModelEntry, ModelTier, ProviderId } from '@shared/types'
import { api } from './api'

/** Queries shared by several screens. Keys start with the scope the main process invalidates. */

export const useGeneralSettings = () => useQuery({ queryKey: ['settings', 'general'], queryFn: () => api('settings.getGeneral') })

export const useAISettings = () => useQuery({ queryKey: ['settings', 'ai'], queryFn: () => api('ai.getSettings') })

/** Developer access of this session (Ctrl+Shift+D). Only builds with a passphrase hash offer it. */
export const useDeveloper = () => useQuery({ queryKey: ['developer'], queryFn: () => api('developer.status'), staleTime: Infinity })

export const useJobs = (limit = 300) => useQuery({ queryKey: ['jobs', limit], queryFn: () => api('jobs.list', { limit }) })

/** Verified free-model registry of one provider, weakest to strongest. Disabled while no provider is known. */
export const useFreeRegistry = (provider: ProviderId | null) =>
  useQuery({
    queryKey: ['settings', 'registry', provider ?? 'none'],
    queryFn: () => api('ai.registry', { provider: provider ?? 'gemini' }),
    enabled: provider !== null,
    staleTime: Infinity
  })

export const PROVIDER_LABELS: Record<ProviderId, string> = { gemini: 'Google Gemini', openai: 'OpenAI' }

const TIER_RANK: Record<ModelTier, number> = { basic: 0, standard: 1, advanced: 2, best_free: 3 }
const STATUS_RANK: Record<FreeModelEntry['status'], number> = { stable: 3, preview: 2, legacy: 1, deprecated: 0 }
const retired = (entry: FreeModelEntry) => (entry.status === 'deprecated' || entry.status === 'legacy' ? 1 : 0)

/** Mirrors the main process's choice under auto-select: stable models first, then the highest tier. */
export function bestFreeModelId(registry: FreeModelEntry[]): string | null {
  const best = [...registry].sort(
    (a, b) => retired(a) - retired(b) || TIER_RANK[b.tier] - TIER_RANK[a.tier] || STATUS_RANK[b.status] - STATUS_RANK[a.status]
  )[0]
  return best?.id ?? null
}

export interface ActiveAI {
  provider: ProviderId
  providerLabel: string
  /** The model processing will use: the auto-selected best free model, or the configured one. */
  model: string
  freeMode: boolean
  autoSelect: boolean
}

/** The provider and model that processing will use, or null when AI is not ready. */
export function useActiveAI(): ActiveAI | null {
  const { data } = useAISettings()
  const active = data?.providers.find((item) => item.provider === data.activeProvider)
  const autoSelect = !!data && data.freeMode && data.autoSelectModel
  const registry = useFreeRegistry(autoSelect && active?.hasKey ? active.provider : null)
  if (!data || !active || !active.hasKey) return null
  // Models whose daily quota is used up are skipped, as the main process does when quota fallback is on.
  const exhausted = new Set(data.freeMode && data.quotaFallback ? data.exhaustedModels.map((entry) => entry.model) : [])
  const usable = (registry.data ?? []).filter((entry) => !exhausted.has(entry.id))
  const model = autoSelect ? bestFreeModelId(usable) : active.model && exhausted.has(active.model) ? bestFreeModelId(usable) ?? active.model : active.model
  if (!model) return null
  return { provider: active.provider, providerLabel: PROVIDER_LABELS[active.provider], model, freeMode: data.freeMode, autoSelect }
}

/** Applies the theme preference to the document, following the system when set to "system". */
export function useThemeSync(): void {
  const { data } = useGeneralSettings()
  const theme = data?.theme ?? 'system'
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && media.matches))
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}
