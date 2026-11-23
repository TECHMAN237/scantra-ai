import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { CircleCheck, CircleX, KeyRound, PlugZap, Trash2 } from 'lucide-react'
import type { AISettingsView, ConnectionTestResult, ProviderConfigView, ProviderId } from '@shared/types'
import { api, notifyError, queryClient } from '@/lib/api'
import { PROVIDER_LABELS } from '@/lib/queries'
import { cn, formatDateTime } from '@/lib/utils'
import { Badge, Button, Card, Field, Input } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/overlays'
import { ModelSelector } from './ModelSelector'

const KEY_HELP: Record<ProviderId, { text: string; linkLabel: string; href: string }> = {
  gemini: { text: 'Gemini API keys are created in', linkLabel: 'Google AI Studio', href: 'https://aistudio.google.com/app/apikey' },
  openai: { text: 'OpenAI API keys are created in the', linkLabel: 'OpenAI platform dashboard', href: 'https://platform.openai.com/api-keys' }
}

type Busy = 'key' | 'model' | 'active' | 'test' | null

export const applyAISettings = (view: AISettingsView) => queryClient.setQueryData(['settings', 'ai'], view)

export function ProviderCard({
  config,
  active,
  freeMode,
  autoSelect,
  secureStorageAvailable
}: {
  config: ProviderConfigView
  active: boolean
  freeMode: boolean
  autoSelect: boolean
  secureStorageAvailable: boolean
}) {
  const { provider, hasKey } = config
  const label = PROVIDER_LABELS[provider]
  const help = KEY_HELP[provider]
  const [apiKey, setApiKey] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const run = async (kind: Exclude<Busy, null>, action: () => Promise<unknown>) => {
    setBusy(kind)
    try {
      await action()
    } catch (error) {
      // The main process explains refusals, for example a model blocked by Free Mode.
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const saveKey = (event: FormEvent) => {
    event.preventDefault()
    const value = apiKey.trim()
    if (value.length < 8) return
    void run('key', async () => {
      applyAISettings(await api('ai.saveKey', { provider, apiKey: value }))
      setApiKey('')
      setTestResult(null)
      await queryClient.invalidateQueries({ queryKey: ['settings', 'models', provider] })
      toast.success(`${label} key saved`)
    })
  }

  const removeKey = async () => {
    try {
      applyAISettings(await api('ai.removeKey', { provider }))
      setTestResult(null)
    } catch (error) {
      notifyError(error)
    }
  }

  const setModel = (model: string) => run('model', async () => applyAISettings(await api('ai.setModel', { provider, model })))

  const applyCustomModel = (event: FormEvent) => {
    event.preventDefault()
    const model = customModel.trim()
    if (!model) return
    void run('model', async () => {
      applyAISettings(await api('ai.setModel', { provider, model }))
      setCustomModel('')
    })
  }

  const test = () =>
    run('test', async () => {
      setTestResult(null)
      setTestResult(await api('ai.test', { provider }))
    })

  const shownTest: { ok: boolean; message: string } | null =
    testResult ??
    (hasKey && config.lastTestedAt !== null && config.lastTestOk !== null
      ? { ok: config.lastTestOk, message: config.lastTestMessage ?? (config.lastTestOk ? 'The connection works.' : 'The connection failed.') }
      : null)

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">{label}</h3>
          {active && <Badge tone="primary">Active</Badge>}
        </div>
        {hasKey && !active && (
          <Button size="sm" loading={busy === 'active'} onClick={() => void run('active', async () => applyAISettings(await api('ai.setActive', { provider })))}>
            Use this provider
          </Button>
        )}
      </div>

      <div className="space-y-5 border-t border-border px-5 py-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px]">
              <KeyRound className={cn('size-4', hasKey ? 'text-success' : 'text-muted-foreground')} />
              {hasKey ? (
                <span className="text-foreground">
                  Key saved{config.keyHint ? ` · ends with ${config.keyHint}` : ''}
                  {!secureStorageAvailable && <span className="text-muted-foreground"> · kept until the app closes</span>}
                </span>
              ) : (
                <span className="text-muted-foreground">No key saved</span>
              )}
            </div>
            {hasKey && (
              <Button variant="destructive-ghost" size="sm" onClick={() => setConfirmRemove(true)}>
                <Trash2 />
                Remove key
              </Button>
            )}
          </div>

          <form onSubmit={saveKey} className="flex items-start gap-2">
            <Input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={hasKey ? 'Paste a new key to replace the saved one' : `Paste your ${label} API key`}
              aria-label={`${label} API key`}
              autoComplete="off"
              spellCheck={false}
              className="flex-1 font-mono"
            />
            <Button type="submit" variant="primary" loading={busy === 'key'} disabled={apiKey.trim().length < 8}>
              Save key
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            {help.text}{' '}
            <a href={help.href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
              {help.linkLabel}
            </a>
            . The link opens in your browser.
          </p>
        </div>

        <Field
          label="Model"
          hint={
            hasKey
              ? 'Used for every page and form processed with this provider. Models are listed weakest to strongest.'
              : 'Verified free models are listed from the registry; save a key to check which ones your account can access.'
          }
        >
          <div className="space-y-2">
            <ModelSelector
              provider={provider}
              hasKey={hasKey}
              selectedModel={config.model}
              freeMode={freeMode}
              autoSelect={autoSelect}
              disabled={busy === 'model'}
              onSelect={(model) => void setModel(model)}
            />
            {!freeMode && hasKey && (
              <form onSubmit={applyCustomModel} className="flex items-center gap-2">
                <Input
                  value={customModel}
                  onChange={(event) => setCustomModel(event.target.value)}
                  placeholder="Or type a model ID that is not in the list (billed by the provider)"
                  aria-label={`Custom ${label} model ID`}
                  maxLength={120}
                  spellCheck={false}
                  className="h-8 flex-1 text-[13px]"
                />
                <Button type="submit" size="sm" loading={busy === 'model' && customModel.trim() !== ''} disabled={!customModel.trim()}>
                  Use
                </Button>
              </form>
            )}
          </div>
        </Field>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" loading={busy === 'test'} disabled={!hasKey} onClick={() => void test()}>
              <PlugZap />
              Test connection
            </Button>
            {hasKey && config.lastTestedAt !== null && busy !== 'test' && (
              <span className="text-xs text-muted-foreground">Last tested {formatDateTime(config.lastTestedAt)}</span>
            )}
          </div>
          {shownTest && busy !== 'test' && (
            <p
              role="status"
              className={cn(
                'flex items-start gap-2 rounded-lg px-3 py-2 text-[13px]',
                shownTest.ok ? 'bg-success-soft text-success' : 'bg-destructive-soft text-destructive'
              )}
            >
              {shownTest.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" /> : <CircleX className="mt-0.5 size-4 shrink-0" />}
              <span>{shownTest.message}</span>
            </p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove the ${label} key?`}
        description={`The saved key is deleted from this computer. Processing with ${label} stops working until you add a key again. Your documents and projects are not affected.`}
        confirmLabel="Remove key"
        onConfirm={removeKey}
      />
    </Card>
  )
}
