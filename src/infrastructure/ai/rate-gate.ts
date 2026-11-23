import { AppError, toAppError, type RateLimitHints } from '@shared/errors'
import type { AIProvider, AIRequest, ProviderConfig } from './types'

/**
 * Paces requests per provider and model so free-tier limits are respected instead of hit.
 *
 * Nothing is assumed up front: the gate learns each model's requests-per-minute limit from the provider's own
 * refusals ("limit: 5 … per minute") and honours the wait it asks for ("retry in 44s"). From then on, requests
 * wait their turn in a 60-second sliding window, so later pages are not refused at all. Shared by every job.
 */
export class RateGate {
  private readonly sent = new Map<string, number[]>()
  private readonly limits = new Map<string, number>()
  private readonly cooldownUntil = new Map<string, number>()
  /** Models whose daily quota is used up (or that this account cannot use), until the given time. */
  private readonly exhaustedUntil = new Map<string, number>()

  constructor(
    private readonly options: { windowMs: number; defaultCooldownMs: number; now: () => number } = {
      windowMs: 60_000,
      defaultCooldownMs: 1_000,
      now: () => Date.now()
    }
  ) {}

  /** Learned requests-per-minute limit of a model, if any. */
  limitOf(key: string): number | undefined {
    return this.limits.get(key)
  }

  /** Waits until a request may be sent, then records it. */
  async acquire(key: string, signal?: AbortSignal, onWait?: (waiting: boolean) => void): Promise<void> {
    let waited = false
    try {
      for (;;) {
        if (signal?.aborted) throw new AppError('CANCELLED')
        const now = this.options.now()
        const recent = (this.sent.get(key) ?? []).filter((time) => now - time < this.options.windowMs)
        this.sent.set(key, recent)
        const limit = this.limits.get(key)
        const cooldown = (this.cooldownUntil.get(key) ?? 0) - now
        const window = limit !== undefined && recent.length >= limit ? recent[recent.length - limit] + this.options.windowMs - now + 250 : 0
        const wait = Math.max(cooldown, window)
        if (wait <= 0) {
          recent.push(now)
          return
        }
        if (!waited) onWait?.(true)
        waited = true
        await delay(wait, signal)
      }
    } finally {
      if (waited) onWait?.(false)
    }
  }

  /** Remembers that a model cannot be used before `until` (daily quota used up, or not available to this key). */
  markExhausted(key: string, until: number): void {
    this.exhaustedUntil.set(key, Math.max(this.exhaustedUntil.get(key) ?? 0, until))
  }

  /** Time until which the model is unusable, or null when it can be used now. */
  exhaustedUntilOf(key: string): number | null {
    const until = this.exhaustedUntil.get(key)
    if (until === undefined || until <= this.options.now()) {
      this.exhaustedUntil.delete(key)
      return null
    }
    return until
  }

  /** Every model currently unusable, for display. */
  exhaustedModels(): { key: string; until: number }[] {
    return [...this.exhaustedUntil.keys()].flatMap((key) => {
      const until = this.exhaustedUntilOf(key)
      return until === null ? [] : [{ key, until }]
    })
  }

  /** Records a refusal: pause this model for the time the provider asked, and remember its limit. */
  penalize(key: string, hints: RateLimitHints | undefined): void {
    const now = this.options.now()
    const pause = hints?.retryAfterMs ? hints.retryAfterMs + 500 : this.options.defaultCooldownMs
    this.cooldownUntil.set(key, Math.max(this.cooldownUntil.get(key) ?? 0, now + pause))
    // Only a limit the provider states is learned; without one, the pause above and the job's retries suffice.
    if (hints?.requestsPerMinute) this.limits.set(key, hints.requestsPerMinute)
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms)
    function done() {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    function abort() {
      clearTimeout(timer)
      reject(new AppError('CANCELLED'))
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/** Wraps a provider so every generation request goes through the gate. Listing models and tests are not paced. */
export class GatedProvider implements AIProvider {
  constructor(
    private readonly inner: AIProvider,
    private readonly gate: RateGate
  ) {}

  get id() {
    return this.inner.id
  }
  get label() {
    return this.inner.label
  }

  getAvailableModels(config: ProviderConfig, signal?: AbortSignal) {
    return this.inner.getAvailableModels(config, signal)
  }
  validateConfiguration(config: ProviderConfig) {
    return this.inner.validateConfiguration(config)
  }
  testConnection(config: ProviderConfig) {
    return this.inner.testConnection(config)
  }
  processImage(request: AIRequest, config: ProviderConfig) {
    return this.paced(request, config, () => this.inner.processImage(request, config))
  }
  processDocument(request: AIRequest, config: ProviderConfig) {
    return this.paced(request, config, () => this.inner.processDocument(request, config))
  }
  generateStructuredOutput(request: AIRequest, config: ProviderConfig) {
    return this.paced(request, config, () => this.inner.generateStructuredOutput(request, config))
  }

  private async paced<T>(request: AIRequest, config: ProviderConfig, call: () => Promise<T>): Promise<T> {
    const key = `${this.inner.id}:${config.model ?? ''}`
    // A model known to be used up for the day is not asked again: that would only spend time.
    const exhausted = this.gate.exhaustedUntilOf(key)
    if (exhausted !== null) throw new AppError('QUOTA', undefined, `${key} quota used up until ${new Date(exhausted).toISOString()}`, { retryAfterMs: exhausted - Date.now() })
    await this.gate.acquire(key, request.signal, request.onWait)
    try {
      return await call()
    } catch (error) {
      const appError = toAppError(error)
      if (appError.code === 'RATE_LIMIT') this.gate.penalize(key, appError.hints)
      // Daily quota: unusable until the reset time the provider gives (nothing is assumed when it gives none).
      // A model this key cannot use: skipped for a day.
      if (appError.code === 'QUOTA' && appError.hints?.retryAfterMs) this.gate.markExhausted(key, Date.now() + appError.hints.retryAfterMs)
      if (appError.code === 'MODEL_NOT_FOUND') this.gate.markExhausted(key, Date.now() + 24 * 3_600_000)
      throw error
    }
  }
}
