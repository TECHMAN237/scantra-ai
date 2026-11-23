import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Copy, KeyRound, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage, notifyError, queryClient } from '@/lib/api'
import { useDeveloper } from '@/lib/queries'
import { Button, Card, CardHeader, ErrorState, Field, Input, Skeleton } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/overlays'

/** After unlocking or locking, every prompt preview must be fetched again (with or without system instructions). */
const refreshEverything = () => queryClient.invalidateQueries()

/**
 * Hidden entry point to developer access: Ctrl+Shift+D. Builds without a passphrase hash ignore the shortcut,
 * so ordinary users never see that the option exists.
 */
export function DeveloperShortcut() {
  const navigate = useNavigate()
  const developer = useDeveloper()
  const [open, setOpen] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.key.toLowerCase() !== 'd') return
      if (!developer.data?.available) return
      event.preventDefault()
      if (developer.data.unlocked) navigate('/settings/developer')
      else setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [developer.data, navigate])

  useEffect(() => {
    if (!open) {
      setPassphrase('')
      setError(null)
    }
  }, [open])

  const unlock = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('developer.unlock', { passphrase })
      setOpen(false)
      await refreshEverything()
      toast.success('Developer access unlocked', { description: 'System prompts are visible until you lock it or close Scantra AI.' })
      navigate('/settings/developer')
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Developer access"
      description="Enter the developer passphrase of this build."
      footer={
        <>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!passphrase} onClick={() => void unlock()}>
            <KeyRound /> Unlock
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (passphrase && !busy) void unlock()
        }}
      >
        <Field label="Passphrase" htmlFor="developer-passphrase" error={error}>
          <Input id="developer-passphrase" type="password" autoFocus autoComplete="off" value={passphrase} maxLength={200} onChange={(event) => setPassphrase(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  )
}

/** Settings › Developer: only reachable while developer access is unlocked. */
export function DeveloperSettings() {
  const navigate = useNavigate()
  const prompts = useQuery({ queryKey: ['developer', 'system-prompts'], queryFn: () => api('developer.systemPrompts') })

  const lock = async () => {
    try {
      await api('developer.lock')
      await refreshEverything()
      toast.success('Developer access locked')
      navigate('/settings/ai')
    } catch (error) {
      notifyError(error)
    }
  }

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    toast.success('Copied to the clipboard')
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Developer access is unlocked"
          description="System prompts appear here and in every prompt preview of the app until you lock it or close Scantra AI. Press Ctrl+Shift+D to come back to this page."
          action={
            <Button size="sm" onClick={() => void lock()}>
              <Lock /> Lock
            </Button>
          }
        />
      </Card>

      {prompts.isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : prompts.isError ? (
        <ErrorState message={prompts.error.message} onRetry={() => void prompts.refetch()} />
      ) : (
        prompts.data?.map((entry) => (
          <Card key={entry.id}>
            <details>
              <summary className="flex cursor-pointer items-center gap-3 px-5 py-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{entry.name}</span>
                  <span className="block text-[13px] text-muted-foreground">{entry.description}</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(event) => {
                    event.preventDefault()
                    void copy(entry.text)
                  }}
                >
                  <Copy /> Copy
                </Button>
              </summary>
              <pre className="max-h-[28rem] overflow-auto border-t border-border bg-muted/50 px-5 py-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">{entry.text}</pre>
            </details>
          </Card>
        ))
      )}
    </div>
  )
}
