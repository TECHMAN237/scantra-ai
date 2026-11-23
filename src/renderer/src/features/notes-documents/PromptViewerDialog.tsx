import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, NotesDocument, PromptStageId, PromptView } from '@shared/types'
import { useActiveAI } from '@/lib/queries'
import { Badge, Button, Skeleton } from '@/components/ui/primitives'
import { Dialog, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays'
import { usePromptView } from './hooks'
import { promptText } from './PromptPanel'

function Section({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</div>
      <pre className="rounded-lg border border-border bg-muted/60 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground">{children}</pre>
    </div>
  )
}

/** One pipeline stage: user prompt, operations, output format — and the system instructions with developer access. */
export function PromptStage({ prompt, note }: { prompt: PromptView | undefined; note?: string }) {
  const ai = useActiveAI()
  const [copied, setCopied] = useState(false)
  if (!prompt) return <Skeleton className="h-64 w-full" />
  const copy = async () => {
    await navigator.clipboard.writeText(promptText(prompt))
    setCopied(true)
    toast.success('Prompt copied to the clipboard')
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {ai ? (
          <>
            <Badge tone="primary">{ai.providerLabel}</Badge>
            <Badge>{ai.model}</Badge>
          </>
        ) : (
          <Badge tone="warning">AI not configured</Badge>
        )}
        <Link to="/settings/ai" className="text-xs text-primary hover:underline">
          Change
        </Link>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={copy}>
          {copied ? <Check /> : <Copy />} Copy prompt
        </Button>
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {prompt.system !== null && <Section title="System instructions · developer">{prompt.system}</Section>}
      <Section title="Operations">{prompt.operations.map((op, index) => `${index + 1}. ${op.name}: ${op.instruction}`).join('\n')}</Section>
      <Section title="User prompt">{prompt.user}</Section>
      <Section title="Expected output format">{prompt.outputFormat}</Section>
    </div>
  )
}

/** The three prompts of the pipeline for the selected page, exactly as the main process builds them. */
export function PromptViewerDialog({
  open,
  onOpenChange,
  document,
  pages,
  selectedIndex
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: NotesDocument
  pages: DocumentPage[]
  selectedIndex: number
}) {
  const [stage, setStage] = useState<PromptStageId>('extraction')
  const index = Math.max(0, Math.min(selectedIndex, pages.length - 1))
  const pageId = pages[index]?.id
  const prompt = usePromptView(document.id, stage, pageId, undefined, open)
  const analysed = pages.filter((page) => page.analysis !== null).length

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="xl" title="AI prompts" description={`What is sent to the AI for page ${index + 1} at each stage of the pipeline. Your API key is never part of a prompt.`}>
      <Tabs value={stage} onValueChange={(value) => setStage(value as PromptStageId)}>
        <TabsList className="mb-4">
          <TabsTrigger value="page">1 · Page analysis</TabsTrigger>
          <TabsTrigger value="document">2 · Document analysis</TabsTrigger>
          <TabsTrigger value="extraction">3 · Extraction</TabsTrigger>
        </TabsList>
        <TabsContent value="page">
          <PromptStage prompt={prompt.data} note="Sent once per page with the page image. The answer is cached per image and reused until the image changes." />
        </TabsContent>
        <TabsContent value="document">
          <PromptStage
            prompt={prompt.data}
            note={
              analysed === pages.length
                ? 'Text only: built from the analyses of every page, then used to propose the order and detect gaps.'
                : `Built from the ${analysed} of ${pages.length} pages analysed so far; the remaining pages are analysed first when you run the analysis.`
            }
          />
        </TabsContent>
        <TabsContent value="extraction">
          <PromptStage prompt={prompt.data} note="Sent with the page image. The context lines come from the analysis of this page, its neighbours and the document." />
        </TabsContent>
      </Tabs>
    </Dialog>
  )
}
