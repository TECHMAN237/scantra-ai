import type { FreeModelEntry, ModelTier, ProviderId } from '@shared/types'

/**
 * VERIFIED FREE-MODEL REGISTRY
 *
 * Every entry below was checked against the provider's official pricing and model pages on the date given.
 * "Free" means the official pricing page lists the model as "Free of charge" under its free tier for the
 * standard API — not that a consumer chatbot is free, and not that the model merely appears in a model list.
 *
 * Update procedure: open the sources, confirm the free-tier cell and the model status, update `verifiedAt`.
 * Models whose free status cannot be confirmed must not be added.
 *
 * Ranking basis (tier): Google documents each generation as more capable than the previous one, and each
 * Flash model as more capable than the matching Flash-Lite. The tiers reflect that documented ordering only;
 * no benchmark numbers are claimed.
 */

const GEMINI_SOURCES = {
  pricing: 'https://aistudio.google.com/docs/pricing',
  models: 'https://aistudio.google.com/docs/models',
  rateLimits: 'https://aistudio.google.com/docs/rate-limits'
}

const VERIFIED_AT = '2026-11-18'

const GEMINI_FREE_NOTE =
  'Free tier: official pricing lists this model as "Free of charge". Google states that free-tier prompts and ' +
  'responses may be used to improve its products. Daily and per-minute quotas apply (see your AI Studio rate-limit page).'

const gemini = (
  id: string,
  label: string,
  tier: ModelTier,
  status: FreeModelEntry['status'],
  limitations: string,
  modelPage: string
): FreeModelEntry => ({
  provider: 'gemini',
  id,
  label,
  free: true,
  tier,
  status,
  vision: true,
  imageInput: true,
  pdfInput: true,
  structuredOutput: true,
  contextTokens: 1_048_576,
  outputTokens: 65_536,
  operations: ['notes', 'extraction', 'analysis'],
  limitations: `${limitations} ${GEMINI_FREE_NOTE}`.trim(),
  sources: [GEMINI_SOURCES.pricing, modelPage, GEMINI_SOURCES.models],
  verifiedAt: VERIFIED_AT
})

export const FREE_MODEL_REGISTRY: FreeModelEntry[] = [
  gemini(
    'gemini-4-hydrogen',
    'Gemini 4 Hydrogen',
    'best_free',
    'stable',
    'Newest generation available on the free tier; the strongest free option for handwriting and mathematics.',
    'https://aistudio.google.com/docs/models/gemini-4-hydrogen'
  ),
  gemini(
    'gemini-3.8-flash',
    'Gemini 3.8 Flash',
    'advanced',
    'stable',
    'Current Flash model; strong reading of handwriting and formulas.',
    'https://aistudio.google.com/docs/models/gemini-3.8-flash'
  ),
  gemini(
    'gemini-3.6-flash',
    'Gemini 3.6 Flash',
    'advanced',
    'stable',
    'Previous-generation Flash model, still supported for production use.',
    'https://aistudio.google.com/docs/models/gemini-3.6-flash'
  ),
  gemini(
    'gemini-3.5-flash-lite',
    'Gemini 3.5 Flash-Lite',
    'standard',
    'stable',
    'Lighter model: faster and with larger free quotas, less accurate on dense handwriting.',
    'https://aistudio.google.com/docs/models/gemini-3.5-flash-lite'
  ),
  gemini(
    'gemini-3-flash-preview',
    'Gemini 3 Flash (preview)',
    'standard',
    'preview',
    'Preview model: Google may retire it without notice.',
    'https://aistudio.google.com/docs/models/gemini-3-flash-preview'
  ),
  gemini(
    'gemini-3.1-flash-lite',
    'Gemini 3.1 Flash-Lite',
    'basic',
    'stable',
    'Oldest supported Flash-Lite model; adequate for clean printed text, weaker on handwriting.',
    'https://aistudio.google.com/docs/models/gemini-3.1-flash-lite'
  ),
  gemini(
    'gemini-2.5-flash-lite',
    'Gemini 2.5 Flash-Lite (legacy)',
    'basic',
    'legacy',
    'Access limited to accounts that already used the 2.5 models; served until further notice.',
    GEMINI_SOURCES.models
  ),
  gemini(
    'gemini-2.5-flash',
    'Gemini 2.5 Flash (deprecated)',
    'standard',
    'deprecated',
    'Deprecated: existing users only; requests are rerouted to gemini-3.5-flash-lite from 1 December 2026.',
    GEMINI_SOURCES.models
  ),
  gemini(
    'gemini-2.5-pro',
    'Gemini 2.5 Pro (deprecated)',
    'advanced',
    'deprecated',
    'Deprecated: existing users only; requests are rerouted to gemini-3.8-flash from 1 December 2026.',
    GEMINI_SOURCES.models
  )
]

/**
 * Providers with no verified free API model. The message is shown instead of a selector.
 * OpenAI's API has no free tier for text or vision models: the "Free" usage tier on its rate-limit page is a
 * monthly spending cap for accounts without credit purchases, and every GPT model is billed per token.
 */
export const NO_FREE_MODEL_NOTES: Record<ProviderId, string | null> = {
  gemini: null,
  openai:
    'No verified free API model is currently available for this provider and task. ' +
    'OpenAI bills every GPT model per token (verified on developers.openai.com/api/docs/pricing and ' +
    '/api/docs/guides/rate-limits, 2026-11-18). Turn Free Mode off to use OpenAI at your own cost.'
}

export const NO_FREE_MODEL_SOURCES: Record<ProviderId, string[]> = {
  gemini: [],
  openai: ['https://developers.openai.com/api/docs/pricing', 'https://developers.openai.com/api/docs/guides/rate-limits']
}

const TIER_RANK: Record<ModelTier, number> = { basic: 0, standard: 1, advanced: 2, best_free: 3 }
const STATUS_RANK: Record<FreeModelEntry['status'], number> = { stable: 3, preview: 2, legacy: 1, deprecated: 0 }

export function freeModelsFor(provider: ProviderId): FreeModelEntry[] {
  return FREE_MODEL_REGISTRY.filter((entry) => entry.provider === provider)
}

export function findFreeModel(provider: ProviderId, modelId: string): FreeModelEntry | undefined {
  return FREE_MODEL_REGISTRY.find((entry) => entry.provider === provider && entry.id === modelId)
}

/** Weakest first, as the selector displays them. */
export function sortByCapability(entries: FreeModelEntry[]): FreeModelEntry[] {
  return [...entries].sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || STATUS_RANK[b.status] - STATUS_RANK[a.status])
}

/**
 * The best verified free model for a task. Stable models are preferred over previews; deprecated and legacy
 * models are only chosen when nothing else is available (or when restricted to the given candidates).
 */
export function bestFreeModel(
  provider: ProviderId,
  operation: FreeModelEntry['operations'][number],
  candidates?: Set<string>
): FreeModelEntry | null {
  const eligible = freeModelsFor(provider).filter(
    (entry) => entry.operations.includes(operation) && (!candidates || candidates.has(entry.id))
  )
  if (!eligible.length) return null
  return eligible.sort(
    (a, b) =>
      (a.status === 'deprecated' || a.status === 'legacy' ? 1 : 0) - (b.status === 'deprecated' || b.status === 'legacy' ? 1 : 0) ||
      TIER_RANK[b.tier] - TIER_RANK[a.tier] ||
      STATUS_RANK[b.status] - STATUS_RANK[a.status]
  )[0]
}
