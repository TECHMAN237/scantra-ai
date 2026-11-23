import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, History } from 'lucide-react'
import { toast } from 'sonner'
import type { ContentCheck, DocumentPage, GapAlert } from '@shared/types'
import { findReviewMarkers } from '@core/notes/content'
import { api, notifyError } from '@/lib/api'
import { Button } from '@/components/ui/primitives'
import { Tooltip } from '@/components/ui/overlays'
import { MarkdownEditor } from './MarkdownEditor'
import { ReviewWarnings } from './ReviewWarnings'
import { useWorkspaceStore } from './workspace-context'
import type { StepId } from './DocumentWorkspace'

/**
 * Editor for one page with debounced auto-save. Remount it (via key) whenever the stored text changes from outside.
 * The save state is published to the workspace toolbar.
 */
export function PageEditor({
  page,
  pages,
  checks,
  gaps,
  initialFind,
  onRestore,
  onNavigate
}: {
  page: DocumentPage
  pages: DocumentPage[]
  checks: ContentCheck[]
  gaps: GapAlert[]
  initialFind: string | null
  onRestore: () => void
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const { saveState, setSaveState } = useWorkspaceStore()
  const [draft, setDraft] = useState(page.content ?? '')
  const latest = useRef(draft)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setSaveState('saved')
    return () => setSaveState('idle')
  }, [setSaveState])

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const content = latest.current
    setSaveState('saving')
    try {
      await api('notes.updatePageContent', { pageId: page.id, content })
      setSaveState(latest.current === content ? 'saved' : 'dirty')
    } catch (error) {
      setSaveState('error')
      notifyError(error, 'Your changes could not be saved')
    }
  }, [page.id, setSaveState])

  const onChange = (markdown: string) => {
    latest.current = markdown
    setDraft(markdown)
    setSaveState('dirty')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), 900)
  }

  // Never lose pending edits when leaving the page or the step.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
        void api('notes.updatePageContent', { pageId: page.id, content: latest.current }).catch(() => undefined)
      }
    },
    [page.id]
  )

  const markers = findReviewMarkers(draft)
  const edited = page.extractedContent !== null && draft !== page.extractedContent

  return (
    <>
      <ReviewWarnings markers={markers.length} checks={checks} gaps={gaps} pages={pages} onNavigate={onNavigate} />
      <MarkdownEditor
        initialContent={page.content ?? ''}
        initialFind={initialFind}
        onChange={onChange}
        toolbarEnd={
          <>
            <Button size="sm" variant={saveState === 'dirty' || saveState === 'error' ? 'primary' : 'secondary'} disabled={saveState === 'saved' || saveState === 'saving'} onClick={() => void save()}>
              Save
            </Button>
            <Tooltip label="Copy the text (Markdown)">
              <Button size="icon-sm" variant="ghost" aria-label="Copy content" onClick={() => void navigator.clipboard.writeText(draft).then(() => toast.success('Content copied to the clipboard'))}>
                <Copy />
              </Button>
            </Tooltip>
            {edited && (
              <Tooltip label="Restore the original AI transcription">
                <Button size="icon-sm" variant="ghost" aria-label="Restore AI transcription" onClick={onRestore}>
                  <History />
                </Button>
              </Tooltip>
            )}
          </>
        }
      />
    </>
  )
}
