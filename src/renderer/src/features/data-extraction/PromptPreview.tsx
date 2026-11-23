import { useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ChevronRight, Copy, Sparkles } from 'lucide-react'
import type { SchemaField } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { useActiveAI } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Badge, Button, Card, Skeleton } from '@/components/ui/primitives'

const blockClass =
  'max-h-80 overflow-auto rounded-lg border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground'

/** Shows exactly what will be sent to the AI for a one-page form, built from the current draft of the schema. */
export function PromptPreview({ projectName, fields, customInstructions }: { projectName: string; fields: SchemaField[]; customInstructions: string }) {
  const [open, setOpen] = useState(false)
  const ai = useActiveAI()
  const draft = fields.map(({ key, label, type, required, description, options }) => ({ key, label, type, required, description, options }))
  // Built by the main process; the system instructions are only part of it with developer access.
  const query = useQuery({
    queryKey: ['extraction', 'prompt', projectName, customInstructions, draft],
    queryFn: () => api('prompts.extraction', { projectName, customInstructions, fields: draft }),
    placeholderData: keepPreviousData,
    enabled: open
  })
  const prompt = query.data

  const copy = async () => {
    if (!prompt) return
    try {
      await navigator.clipboard.writeText(prompt.system ? `System instructions:\n${prompt.system}\n\nPrompt:\n${prompt.full}` : prompt.full)
      toast.success('Prompt copied to the clipboard')
    } catch (error) {
      notifyError(error, 'The prompt could not be copied')
    }
  }

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl px-5 py-3.5 text-left"
      >
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        <span className="text-sm font-semibold text-foreground">AI prompt preview</span>
        <span className="truncate text-[13px] text-muted-foreground">What the AI receives with each form</span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t border-border px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {ai ? (
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                <Sparkles className="size-4 text-primary" />
                <span>Sent to</span>
                <Badge tone="primary">{ai.providerLabel}</Badge>
                <span className="font-mono text-xs text-foreground">{ai.model}</span>
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                No AI provider is configured yet.{' '}
                <Link to="/settings/ai" className="font-medium text-primary hover:underline">
                  Open AI settings
                </Link>
              </p>
            )}
            <Button size="sm" onClick={copy}>
              <Copy /> Copy
            </Button>
          </div>
          {prompt?.system && (
            <div className="flex flex-col gap-1.5">
              <h4 className="text-[13px] font-medium text-foreground">System instructions · developer</h4>
              <pre className={blockClass}>{prompt.system}</pre>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <h4 className="text-[13px] font-medium text-foreground">Prompt</h4>
            {prompt ? <pre className={blockClass}>{prompt.full}</pre> : <Skeleton className="h-40 w-full" />}
            <p className="text-xs text-muted-foreground">
              Preview for a one-page form. The page images of the form are attached to this prompt, and the page count follows each form.
            </p>
          </div>
        </div>
      )}
    </Card>
  )
}
