import { eq } from 'drizzle-orm'
import { aiProviderSettings, appSettings } from '@infra/database/schema'
import type { ProviderConfig } from '@infra/ai/types'
import { bestFreeModel, findFreeModel, freeModelsFor, NO_FREE_MODEL_NOTES, sortByCapability } from '@infra/ai/free-models'
import { FreeModelPolicy } from '@infra/ai/policy'
import type {
  AIModelInfo,
  AISettingsView,
  ConnectionTestResult,
  FreeModelEntry,
  GeneralSettings,
  ProviderConfigView,
  ProviderId
} from '@shared/types'
import { DEFAULT_GENERAL_SETTINGS } from '@shared/constants'
import { AppError, toAppError } from '@shared/errors'
import { now, parseJson, type AppContext } from './context'

const GENERAL_KEY = 'general'
const AI_KEY = 'ai'

interface AIPreferences {
  freeMode: boolean
  autoSelectModel: boolean
  /** Free Mode only: when a free model's daily quota is used up, continue with the next verified free model. */
  quotaFallback: boolean
}

const DEFAULT_AI_PREFERENCES: AIPreferences = { freeMode: true, autoSelectModel: true, quotaFallback: true }

export type AIOperation = FreeModelEntry['operations'][number]

/** Application preferences and AI provider credentials. The API key never leaves this service unencrypted. */
export class SettingsService {
  /** Used only when OS encryption is unavailable: keys then live for the session and are never written to disk. */
  private readonly sessionKeys = new Map<ProviderId, string>()
  /** Discovered model lists, cached briefly so settings changes do not trigger a provider request each time. */
  private readonly discoveryCache = new Map<string, { at: number; models: AIModelInfo[] }>()

  constructor(private readonly ctx: AppContext) {}

  // ---------- generic key/value ----------

  private async readSetting<T>(key: string, fallback: T): Promise<T> {
    const [row] = await this.ctx.db.select().from(appSettings).where(eq(appSettings.key, key))
    return { ...fallback, ...parseJson<Partial<T>>(row?.valueJson, {}) }
  }

  private async writeSetting(key: string, value: unknown): Promise<void> {
    const valueJson = JSON.stringify(value)
    await this.ctx.db
      .insert(appSettings)
      .values({ key, valueJson, updatedAt: now() })
      .onConflictDoUpdate({ target: appSettings.key, set: { valueJson, updatedAt: now() } })
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
  }

  async getGeneral(): Promise<GeneralSettings> {
    const stored = await this.readSetting<GeneralSettings>(GENERAL_KEY, DEFAULT_GENERAL_SETTINGS)
    return { ...stored, defaultPdf: { ...DEFAULT_GENERAL_SETTINGS.defaultPdf, ...stored.defaultPdf } }
  }

  async setGeneral(settings: GeneralSettings): Promise<GeneralSettings> {
    await this.writeSetting(GENERAL_KEY, settings)
    return this.getGeneral()
  }

  async getAIPreferences(): Promise<AIPreferences> {
    return this.readSetting<AIPreferences>(AI_KEY, DEFAULT_AI_PREFERENCES)
  }

  async setFreeMode(enabled: boolean): Promise<AISettingsView> {
    await this.writeSetting(AI_KEY, { ...(await this.getAIPreferences()), freeMode: enabled })
    return this.getAISettings()
  }

  async setAutoSelect(enabled: boolean): Promise<AISettingsView> {
    await this.writeSetting(AI_KEY, { ...(await this.getAIPreferences()), autoSelectModel: enabled })
    return this.getAISettings()
  }

  async setQuotaFallback(enabled: boolean): Promise<AISettingsView> {
    await this.writeSetting(AI_KEY, { ...(await this.getAIPreferences()), quotaFallback: enabled })
    return this.getAISettings()
  }

  /** Time until which a model cannot be used (daily quota used up), or null. */
  private exhaustedUntil(provider: ProviderId, model: string): number | null {
    return this.ctx.providers.gate.exhaustedUntilOf(`${provider}:${model}`)
  }

  // ---------- provider rows ----------

  private async row(provider: ProviderId) {
    const [row] = await this.ctx.db.select().from(aiProviderSettings).where(eq(aiProviderSettings.provider, provider))
    return row
  }

  private async upsert(provider: ProviderId, values: Partial<typeof aiProviderSettings.$inferInsert>) {
    await this.ctx.db
      .insert(aiProviderSettings)
      .values({ provider, updatedAt: now(), ...values })
      .onConflictDoUpdate({ target: aiProviderSettings.provider, set: { ...values, updatedAt: now() } })
  }

  private readKey(provider: ProviderId, encryptedKey: string | null | undefined): string | null {
    const session = this.sessionKeys.get(provider)
    if (session) return session
    if (!encryptedKey || !this.ctx.cipher.isAvailable()) return null
    try {
      return this.ctx.cipher.decrypt(encryptedKey)
    } catch (error) {
      this.ctx.logger.error(`Stored ${provider} key could not be decrypted`, String(error))
      return null
    }
  }

  async getAISettings(): Promise<AISettingsView> {
    const rows = await this.ctx.db.select().from(aiProviderSettings)
    const preferences = await this.getAIPreferences()
    const providers: ProviderConfigView[] = this.ctx.providers.ids().map((provider) => {
      const row = rows.find((item) => item.provider === provider)
      const hasKey = this.readKey(provider, row?.encryptedKey) !== null
      return {
        provider,
        hasKey,
        keyHint: hasKey ? (row?.keyHint ?? null) : null,
        model: row?.model ?? null,
        lastTestOk: row?.lastTestOk ?? null,
        lastTestMessage: row?.lastTestMessage ?? null,
        lastTestedAt: row?.lastTestedAt ?? null
      }
    })
    const active = rows.find((row) => row.isActive)?.provider as ProviderId | undefined
    return {
      activeProvider: active ?? null,
      providers,
      freeMode: preferences.freeMode,
      autoSelectModel: preferences.autoSelectModel,
      quotaFallback: preferences.quotaFallback,
      exhaustedModels: this.ctx.providers.gate.exhaustedModels().map(({ key, until }) => ({ model: key.slice(key.indexOf(':') + 1), until })),
      secureStorageAvailable: this.ctx.cipher.isAvailable()
    }
  }

  async saveKey(provider: ProviderId, apiKey: string): Promise<AISettingsView> {
    const key = apiKey.trim()
    this.discoveryCache.clear()
    const problems = this.ctx.providers.get(provider).validateConfiguration({ apiKey: key, model: null })
    if (problems.length) throw new AppError('VALIDATION', problems[0])
    const keyHint = key.slice(-4)
    const reset = { lastTestOk: null, lastTestMessage: null, lastTestedAt: null }
    if (this.ctx.cipher.isAvailable()) {
      this.sessionKeys.delete(provider)
      await this.upsert(provider, { encryptedKey: this.ctx.cipher.encrypt(key), keyHint, ...reset })
    } else {
      this.sessionKeys.set(provider, key)
      await this.upsert(provider, { encryptedKey: null, keyHint, ...reset })
    }
    const settings = await this.getAISettings()
    if (!settings.activeProvider) return this.setActive(provider)
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
    return settings
  }

  async removeKey(provider: ProviderId): Promise<AISettingsView> {
    this.sessionKeys.delete(provider)
    await this.upsert(provider, {
      encryptedKey: null,
      keyHint: null,
      isActive: false,
      lastTestOk: null,
      lastTestMessage: null,
      lastTestedAt: null
    })
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
    return this.getAISettings()
  }

  /** Records the user's model choice. With Free Mode on, only verified free models are accepted. */
  async setModel(provider: ProviderId, model: string): Promise<AISettingsView> {
    const { freeMode } = await this.getAIPreferences()
    new FreeModelPolicy(freeMode).assertAllowed(provider, model.trim())
    await this.upsert(provider, { model: model.trim() })
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
    return this.getAISettings()
  }

  async setActive(provider: ProviderId): Promise<AISettingsView> {
    this.ctx.providers.get(provider)
    await this.ctx.db.update(aiProviderSettings).set({ isActive: false })
    await this.upsert(provider, { isActive: true })
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
    return this.getAISettings()
  }

  /** Decrypted configuration of one provider, for use inside the main process only. */
  async getProviderConfig(provider: ProviderId): Promise<ProviderConfig | null> {
    const row = await this.row(provider)
    const apiKey = this.readKey(provider, row?.encryptedKey)
    return apiKey ? { apiKey, model: row?.model ?? null } : null
  }

  /**
   * The provider, credentials and model a job must use. This is the single gate every AI request passes:
   * with Free Mode on, the model is checked against the verified registry and no fallback to a paid model exists.
   */
  async requireActive(operation: AIOperation = 'notes'): Promise<{ provider: ProviderId; config: ProviderConfig & { model: string } }> {
    const settings = await this.getAISettings()
    if (!settings.activeProvider) throw new AppError('AI_NOT_CONFIGURED')
    const provider = settings.activeProvider
    const config = await this.getProviderConfig(provider)
    if (!config) throw new AppError('AI_NOT_CONFIGURED')

    let model = config.model
    if (settings.freeMode && settings.autoSelectModel) {
      const best = bestFreeModel(provider, operation)
      if (!best) {
        throw new AppError(
          'AI_NOT_CONFIGURED',
          NO_FREE_MODEL_NOTES[provider] ?? 'No verified free API model is currently available for this provider and task.'
        )
      }
      model = best.id
    }
    if (!model) {
      throw new AppError('AI_NOT_CONFIGURED', 'No AI model is selected. Choose a model in Settings › AI Configuration.')
    }
    new FreeModelPolicy(settings.freeMode).assertAllowed(provider, model)

    // Daily quota used up: with Free Mode on, continue with the best verified free model that still has quota.
    // Only free models are candidates, so this never moves to a paid model.
    const until = this.exhaustedUntil(provider, model)
    if (until !== null) {
      const { quotaFallback } = await this.getAIPreferences()
      const candidates = new Set(freeModelsFor(provider).filter((entry) => this.exhaustedUntil(provider, entry.id) === null).map((entry) => entry.id))
      const next = settings.freeMode && quotaFallback ? bestFreeModel(provider, operation, candidates) : null
      if (!next) {
        const resets = Math.min(until, ...freeModelsFor(provider).map((entry) => this.exhaustedUntil(provider, entry.id) ?? until))
        const time = new Date(resets).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        throw new AppError(
          'QUOTA',
          settings.freeMode && quotaFallback
            ? `Every free model has used its daily quota for your API key. Quotas come back around ${time}; then use "Retry failed".`
            : `The daily quota of ${model} is used up until about ${time}. Turn on "Continue with another free model" in Settings › AI Configuration, or retry after that time.`,
          `all models exhausted for ${provider}`,
          { retryAfterMs: resets - Date.now() }
        )
      }
      model = next.id
    }
    return { provider, config: { apiKey: config.apiKey, model } }
  }

  registry(provider: ProviderId): FreeModelEntry[] {
    return sortByCapability(freeModelsFor(provider))
  }

  /**
   * Models offered in the selector. Verified free models come first (weakest to strongest) and are marked with
   * their registry entry; models discovered from the provider but not verified as free are included only when
   * Free Mode is off, flagged as unverified. Discovery failures never hide the registry.
   */
  async listModels(provider: ProviderId): Promise<AIModelInfo[]> {
    const { freeMode } = await this.getAIPreferences()
    const registry = this.registry(provider).map((entry) => ({ id: entry.id, label: entry.label, registry: entry }))
    const config = await this.getProviderConfig(provider)
    if (!config) return registry
    const cacheKey = provider + ':' + config.apiKey.slice(-6)
    const cached = this.discoveryCache.get(cacheKey)
    let discovered: AIModelInfo[] = []
    try {
      if (cached && Date.now() - cached.at < 5 * 60_000) discovered = cached.models
      else {
        discovered = await this.ctx.providers.get(provider).getAvailableModels(config)
        this.discoveryCache.set(cacheKey, { at: Date.now(), models: discovered })
      }
    } catch (error) {
      this.ctx.logger.error(`Model discovery failed for ${provider}`, toAppError(error).detail)
      return registry
    }
    const available = new Set(discovered.map((model) => model.id))
    const verified = registry.filter((model) => available.has(model.id) || model.registry.status === 'legacy' || model.registry.status === 'deprecated')
    if (freeMode) return verified.length ? verified : registry
    const unverified = discovered
      .filter((model) => !findFreeModel(provider, model.id))
      .map((model) => ({ ...model, unverified: true }))
    return [...verified, ...unverified]
  }

  async testConnection(provider: ProviderId): Promise<ConnectionTestResult> {
    const config = await this.getProviderConfig(provider)
    if (!config) return { ok: false, message: 'Add an API key for this provider first.', models: [] }
    const result = await this.ctx.providers.get(provider).testConnection(config)
    await this.upsert(provider, { lastTestOk: result.ok, lastTestMessage: result.message, lastTestedAt: now() })
    this.ctx.emit({ type: 'invalidate', scope: 'settings' })
    return result
  }
}
