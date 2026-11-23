import { useState } from 'react'
import { Check, Copy, Expand, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import type { PromptView } from '@shared/types'
import { useActiveAI } from '@/lib/queries'
import { Badge, Button, Textarea } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/overlays'
import { Link } from 'react-router-dom'

const EXAMPLES = [
  'Preserve all mathematical formulas.',
  'Do not summarize the content.',
  'Correct only spelling and grammar.',
  'Keep the original order of the course.',
  'Explain unclear headings but do not invent missing content.'
]

function Section({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</div>
      <pre className="rounded-lg border border-border bg-muted/60 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">{children}</pre>
    </div>
  )
}

/** Text to copy: the system instructions are part of it only when the main process sent them (developer access). */
export const promptText = (prompt: PromptView) => (prompt.system ? `${prompt.system}\n\n${prompt.full}` : prompt.full)

function PromptSections({ prompt }: { prompt: PromptView }) {
  return (
    <div className="space-y-3">
      {prompt.system !== null && <Section title="System instructions · developer">{prompt.system}</Section>}
      <Section title="Operations">{prompt.operations.map((op, index) => `${index + 1}. ${op.name}: ${op.instruction}`).join('\n')}</Section>
      <Section title="User prompt (sent with the page image)">{prompt.user}</Section>
      <Section title="Expected output format">{prompt.outputFormat}</Section>
    </div>
  )
}

/**
 * Shows exactly what will be sent to the AI for the selected page, and lets the user add their own instructions.
 * The API key is never part of the prompt and is never displayed here.
 */
export function PromptPanel({
  prompt,
  customInstructions,
  savedInstructions,
  onChange,
  onSave,
  saving
}: {
  prompt: PromptView
  customInstructions: string
  savedInstructions: string
  onChange: (value: string) => void
  onSave: () => void
  saving: boolean
}) {
  const ai = useActiveAI()
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const dirty = customInstructions !== savedInstructions

  const copy = async () => {
    await navigator.clipboard.writeText(promptText(prompt))
    setCopied(true)
    toast.success('Prompt copied to the clipboard')
    setTimeout(() => setCopied(false), 1500)
  }

  const instructionsEditor = (rows: number) => (
    <div className="space-y-2">
      <Textarea
        rows={rows}
        value={customInstructions}
        onChange={(event) => onChange(event.target.value)}
        maxLength={4000}
        placeholder="Add your own instructions for the AI, for example: “Preserve all mathematical formulas.”"
        aria-label="Custom instructions"
      />
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.filter((example) => !customInstructions.includes(example)).map((example) => (
          <button
            key={example}
            onClick={() => onChange(customInstructions.trim() ? `${customInstructions.trim()}\n${example}` : example)}
            className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
          >
            + {example}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" onClick={onSave} loading={saving} disabled={!dirty}>
          <Save /> Save instructions
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onChange('')} disabled={!customInstructions}>
          <RotateCcw /> Reset to default
        </Button>
        {dirty && <span className="text-xs text-warning">Unsaved changes</span>}
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {ai ? (
          <>
            <Badge tone="primary">{ai.providerLabel}</Badge>
            <Badge>{ai.model}</Badge>
          </>
        ) : (
          <Badge tone="warning">No AI provider configured</Badge>
        )}
        <Link to="/settings/ai" className="text-xs text-primary hover:underline">
          Change
        </Link>
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={copy}>
            {copied ? <Check /> : <Copy />} Copy prompt
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setExpanded(true)}>
            <Expand /> Full screen
          </Button>
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[13px] font-medium text-foreground">Your instructions</div>
        {instructionsEditor(3)}
      </div>

      <PromptSections prompt={prompt} />

      <Dialog
        open={expanded}
        onOpenChange={setExpanded}
        size="full"
        title="AI prompt"
        description="This is the complete request sent with the page image. Edit your instructions on the left; the prompt on the right updates as you type."
      >
        <div className="grid h-full grid-cols-2 gap-6 max-[1000px]:grid-cols-1">
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-foreground">Your instructions</div>
            {instructionsEditor(14)}
          </div>
          <PromptSections prompt={prompt} />
        </div>
      </Dialog>
    </div>
  )
}
