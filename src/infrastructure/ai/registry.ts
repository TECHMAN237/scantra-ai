import type { ProviderId } from '@shared/types'
import { AppError } from '@shared/errors'
import type { AIProvider, FetchLike } from './types'
import { GeminiProvider } from './providers/gemini'
import { OpenAIProvider } from './providers/openai'
import { GatedProvider, RateGate } from './rate-gate'

/** Lookup of the available provider adapters. Adding a provider means registering one more adapter here. */
export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, AIProvider>()
  /** One gate for the whole app: every job shares the same per-model rate limits. */
  readonly gate: RateGate

  constructor(providers: AIProvider[], gate: RateGate = new RateGate()) {
    this.gate = gate
    for (const provider of providers) this.providers.set(provider.id, new GatedProvider(provider, gate))
  }

  static default(fetchImpl: FetchLike = fetch): ProviderRegistry {
    return new ProviderRegistry([new GeminiProvider(fetchImpl), new OpenAIProvider(fetchImpl)])
  }

  get(id: ProviderId): AIProvider {
    const provider = this.providers.get(id)
    if (!provider) throw new AppError('AI_NOT_CONFIGURED', `Unknown AI provider "${id}".`)
    return provider
  }

  ids(): ProviderId[] {
    return [...this.providers.keys()]
  }
}
