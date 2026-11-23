import type { ProviderId } from '@shared/types'
import { AppError } from '@shared/errors'
import { findFreeModel, freeModelsFor, NO_FREE_MODEL_NOTES } from './free-models'

/**
 * Cost-safety policy enforced inside the AI service layer, independently of the UI.
 * With Free Mode on, a request may only reach a provider when its model is on the verified free registry.
 * There is deliberately no fallback to another model here: a blocked request fails with an explanation.
 */
export class FreeModelPolicy {
  constructor(private readonly freeMode: boolean) {}

  /** Throws AI_NOT_CONFIGURED (with guidance) when the model may not be used. */
  assertAllowed(provider: ProviderId, model: string): void {
    if (!this.freeMode) return
    if (findFreeModel(provider, model)) return
    const alternatives = freeModelsFor(provider).filter((entry) => entry.status === 'stable')
    const suggestion = alternatives.length
      ? `Verified free models for this provider: ${alternatives.map((entry) => entry.id).join(', ')}.`
      : (NO_FREE_MODEL_NOTES[provider] ?? 'This provider has no verified free model.')
    throw new AppError(
      'AI_NOT_CONFIGURED',
      `Free Mode is on and "${model}" is not on the verified free-model list, so the request was not sent. ${suggestion} ` +
        'Choose one of them in Settings › AI Configuration, or turn Free Mode off to use this model at your own cost.',
      `policy blocked ${provider}/${model}`
    )
  }

  isAllowed(provider: ProviderId, model: string): boolean {
    return !this.freeMode || !!findFreeModel(provider, model)
  }
}
