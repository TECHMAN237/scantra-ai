import { useState } from 'react'
import { Clock, Lock, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { ProviderId } from '@shared/types'
import { api, errorMessage, notifyError, queryClient } from '@/lib/api'
import { useAISettings } from '@/lib/queries'
import { Card, ErrorState, Skeleton } from '@/components/ui/primitives'
import { Switch } from '@/components/ui/overlays'
import { SettingRow } from './controls'
import { ProviderCard, applyAISettings } from './ProviderCard'

const PROVIDER_ORDER: ProviderId[] = ['gemini', 'openai']

type Toggling = 'free' | 'auto' | 'fallback' | null

/** Free Mode, auto-select and quota fallback switches. All are enforced in the main process; this card only reflects them. */
function FreeModeCard({
  freeMode,
  autoSelect,
  quotaFallback,
  exhausted
}: {
  freeMode: boolean
  autoSelect: boolean
  quotaFallback: boolean
  exhausted: { model: string; until: number }[]
}) {
  const [toggling, setToggling] = useState<Toggling>(null)

  const setFreeMode = async (enabled: boolean) => {
    setToggling('free')
    try {
      applyAISettings(await api('ai.setFreeMode', { enabled }))
      // The model lists depend on Free Mode (unverified models are hidden while it is on).
      await queryClient.invalidateQueries({ queryKey: ['settings', 'models'] })
    } catch (error) {
      notifyError(error)
    } finally {
      setToggling(null)
    }
  }

  const setAutoSelect = async (enabled: boolean) => {
    setToggling('auto')
    try {
      applyAISettings(await api('ai.setAutoSelect', { enabled }))
    } catch (error) {
      notifyError(error)
    } finally {
      setToggling(null)
    }
  }

  const setQuotaFallback = async (enabled: boolean) => {
    setToggling('fallback')
    try {
      applyAISettings(await api('ai.setQuotaFallback', { enabled }))
    } catch (error) {
      notifyError(error)
    } finally {
      setToggling(null)
    }
  }

  return (
    <Card>
      <div className="flex items-start gap-3 px-5 pt-4 pb-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Lock className="size-4" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Free Mode</h3>
          <p className="mt-0.5 text-[13px] text-muted-foreground">Keeps every AI request on models verified as free of charge.</p>
        </div>
      </div>
      <div className="border-t border-border">
        <SettingRow
          label="Free Mode"
          htmlFor="ai-free-mode"
          description="Only models verified as free on the provider's official pricing page can be used. The check is enforced in the AI service layer, not just here — no request is ever sent to a paid model while Free Mode is on."
        >
          <Switch id="ai-free-mode" checked={freeMode} disabled={toggling !== null} onCheckedChange={(enabled) => void setFreeMode(enabled)} />
        </SettingRow>
        <SettingRow
          label="Automatically use the best available free model for this task"
          htmlFor="ai-auto-select"
          description={
            freeMode
              ? 'The strongest stable model of the verified free registry is chosen for each task. Your manual selection is used only when this is off.'
              : 'Available only while Free Mode is on: auto-select only ever picks from the verified free registry.'
          }
        >
          <Switch
            id="ai-auto-select"
            checked={freeMode && autoSelect}
            disabled={!freeMode || toggling !== null}
            onCheckedChange={(enabled) => void setAutoSelect(enabled)}
          />
        </SettingRow>
        <SettingRow
          label="Continue with another free model when a daily quota is used up"
          htmlFor="ai-quota-fallback"
          description={
            freeMode
              ? 'Free API keys allow a limited number of requests per model and per day. When one model reaches its limit, the next verified free model takes over, so pages keep being processed. The model used is shown for each task in Processing History.'
              : 'Available only while Free Mode is on, so it never moves to a paid model.'
          }
        >
          <Switch
            id="ai-quota-fallback"
            checked={freeMode && quotaFallback}
            disabled={!freeMode || toggling !== null}
            onCheckedChange={(enabled) => void setQuotaFallback(enabled)}
          />
        </SettingRow>
      </div>
      {exhausted.length > 0 && (
        <div className="flex items-start gap-3 border-t border-border px-5 py-3 text-[13px]" role="status">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium text-foreground">Daily quota used up</p>
            <ul className="mt-0.5 text-muted-foreground">
              {exhausted.map((entry) => (
                <li key={entry.model}>
                  <span className="font-mono text-xs text-foreground">{entry.model}</span> — available again around{' '}
                  {new Date(entry.until).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {!freeMode && (
        <div className="flex items-start gap-3 border-t border-border bg-warning-soft px-5 py-3 text-[13px]" role="status">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="text-foreground">Free Mode is off: any model your account can access may be used and billed by the provider.</p>
        </div>
      )}
    </Card>
  )
}

export function AISettings() {
  const query = useAISettings()

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    )
  }
  if (query.error || !query.data) {
    return (
      <div className="-m-6">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    )
  }

  const settings = query.data
  const providers = PROVIDER_ORDER.flatMap((id) => settings.providers.filter((item) => item.provider === id))

  return (
    <div className="space-y-4">
      <FreeModeCard freeMode={settings.freeMode} autoSelect={settings.autoSelectModel} quotaFallback={settings.quotaFallback} exhausted={settings.exhaustedModels} />

      {!settings.secureStorageAvailable && (
        <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium text-foreground">Secure storage is unavailable on this system</p>
            <p className="text-muted-foreground">
              Your API key cannot be encrypted here, so it is kept in memory only until Scantra AI closes. You will need to enter it again the next
              time you open the app.
            </p>
          </div>
        </div>
      )}

      {providers.map((config) => (
        <ProviderCard
          key={config.provider}
          config={config}
          active={settings.activeProvider === config.provider}
          freeMode={settings.freeMode}
          autoSelect={settings.autoSelectModel}
          secureStorageAvailable={settings.secureStorageAvailable}
        />
      ))}

      <Card className="flex items-start gap-3 px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <ShieldCheck className="size-4" />
        </span>
        <div className="text-[13px]">
          <h3 className="text-sm font-semibold text-foreground">Privacy</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
            <li>When a page or form is processed, its image and your instructions are sent directly from this computer to the selected provider.</li>
            <li>Nothing passes through a Scantra server.</li>
            <li>
              {settings.secureStorageAvailable
                ? 'Your API key is stored encrypted with Windows credential protection and is never shown again after you save it.'
                : 'Your API key is never shown again after you save it. On systems with Windows credential protection it is stored encrypted; on this system it is kept only until the app closes.'}
            </li>
            <li>
              Free-tier usage is subject to the provider's quotas and rate limits; when a quota is exhausted the task fails with an explanation and
              can be retried later — Scantra AI never switches to a paid model by itself.
            </li>
          </ul>
        </div>
      </Card>
    </div>
  )
}
