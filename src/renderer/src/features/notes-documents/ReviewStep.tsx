import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, ChevronLeft, ChevronRight, PenLine, Play, RefreshCw, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, NotesDocument } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { api, notifyError } from '@/lib/api'
import { useActiveAI } from '@/lib/queries'
import { plural } from '@/lib/utils'
import { Badge, Button, EmptyState, Input, Spinner } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/overlays'
import { ImageViewer } from '@/components/ImageViewer'
import { PageRail } from './PageRail'
import { PageEditor } from './PageEditor'
import { useContentChecks, useGaps } from './hooks'
import { gapsTouchingPage } from './order-utils'
import type { StepId } from './DocumentWorkspace'

const countMatches = (text: string, needle: string): number => {
  if (!needle) return 0
  const haystack = text.toLowerCase()
  let count = 0
  let at = haystack.indexOf(needle)
  while (at !== -1) {
    count++
    at = haystack.indexOf(needle, at + needle.length)
  }
  return count
}

/** Document-wide search: lists the pages whose content matches and jumps to them. */
function DocumentFind({ pages, onJump }: { pages: DocumentPage[]; onJump: (pageId: string, query: string) => void }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const needle = query.trim().toLowerCase()
  const results = useMemo(
    () =>
      needle
        ? pages.map((page, index) => ({ page, index, count: countMatches(page.content ?? '', needle) })).filter((item) => item.count > 0)
        : [],
    [pages, needle]
  )
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && results[0]) onJump(results[0].page.id, query.trim())
          if (event.key === 'Escape') setOpen(false)
        }}
        placeholder="Find in all pages"
        aria-label="Find in all pages"
        className="h-7 w-48 pl-7 text-xs"
      />
      {open && needle && (
        <div className="absolute top-full right-0 z-30 mt-1 w-72 rounded-lg border border-border bg-card p-1 shadow-xl">
          {results.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No page contains “{query.trim()}”.</p>
          ) : (
            <ul className="max-h-64 overflow-y-auto">
              {results.map((item) => (
                <li key={item.page.id}>
                  <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted" onMouseDown={(event) => event.preventDefault()} onClick={() => onJump(item.page.id, query.trim())}>
                    <span className="font-medium text-foreground">Page {item.index + 1}</span>
                    <span className="truncate text-muted-foreground">{item.page.analysis?.topic ?? item.page.originalFileName}</span>
                    <Badge className="ml-auto">{plural(item.count, 'match', 'matches')}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** Step 4: original page on the left, editable transcription on the right. */
export function ReviewStep({
  document,
  pages,
  focusPageId,
  onNavigate
}: {
  document: NotesDocument
  pages: DocumentPage[]
  focusPageId: string | null
  onNavigate: (step: StepId, pageId?: string) => void
}) {
  const ai = useActiveAI()
  const checks = useContentChecks(document.id)
  const gaps = useGaps(document.id)
  const [selectedId, setSelectedId] = useState<string | null>(focusPageId ?? pages.find((page) => page.content !== null)?.id ?? null)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [findQuery, setFindQuery] = useState<string | null>(null)
  // Bumped when the stored text is replaced from outside the editor (restore, reprocess, inserted suggestion).
  const [revision, setRevision] = useState(0)
  const lastExtracted = useRef(new Map<string, string | null>())

  const selected = pages.find((page) => page.id === selectedId) ?? pages[0] ?? null
  const index = selected ? pages.indexOf(selected) : 0

  // A new extraction (reprocess) replaces the stored text from outside the editor: remount it.
  useEffect(() => {
    if (!selected) return
    const known = lastExtracted.current.get(selected.id)
    if (known !== undefined && known !== selected.extractedContent) setRevision((value) => value + 1)
    lastExtracted.current.set(selected.id, selected.extractedContent)
  }, [selected])

  if (pages.length === 0 || !selected) {
    return (
      <EmptyState
        icon={PenLine}
        title="Nothing to review yet"
        description="Import pages and process them with the AI. The transcription of each page will appear here, next to the original image."
        action={<Button variant="primary" onClick={() => onNavigate('pages')}>Go to Pages</Button>}
      />
    )
  }

  const process = (reprocess: boolean) =>
    api('notes.process', { documentId: document.id, pageIds: [selected.id], reprocess })
      .then(() => toast.success(`Page ${index + 1} sent for processing`))
      .catch(notifyError)

  const remaining = pages.filter((page) => page.status !== 'processed').length
  const pageChecks = (checks.data ?? []).filter((check) => check.pageId === selected.id)
  const pageGaps = gapsTouchingPage(gaps.data ?? [], selected.id)

  return (
    <div className="flex h-full">
      <PageRail pages={pages} selectedId={selected.id} onSelect={setSelectedId} />

      <ImageViewer
        className="w-[44%] min-w-[300px] shrink-0 border-r border-border"
        src={mediaUrl('page', selected.id, selected.updatedAt)}
        alt={`Page ${index + 1}`}
        rotation={selected.rotation}
        toolbarStart={
          <span className="truncate">
            <span className="font-medium text-foreground">Original · page {index + 1}</span> · {selected.originalFileName}
          </span>
        }
      />

      <section className="flex min-w-0 flex-1 flex-col bg-card">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
          <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={index === 0} onClick={() => setSelectedId(pages[index - 1].id)}>
            <ChevronLeft />
          </Button>
          <span className="text-[13px] font-medium text-foreground tabular-nums">
            Page {index + 1} / {pages.length}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={index === pages.length - 1} onClick={() => setSelectedId(pages[index + 1].id)}>
            <ChevronRight />
          </Button>
          {selected.content !== null && selected.extractedContent !== null && selected.content !== selected.extractedContent && <Badge tone="primary">Edited</Badge>}
          <div className="ml-auto flex items-center gap-2">
            <DocumentFind
              pages={pages}
              onJump={(pageId, query) => {
                setFindQuery(query)
                setSelectedId(pageId)
                setRevision((value) => value + 1)
              }}
            />
            {remaining > 0 && <span className="text-xs text-muted-foreground">{plural(remaining, 'page')} not processed</span>}
            <Button size="sm" variant="subtle" onClick={() => onNavigate('export')}>
              Export <ArrowRight />
            </Button>
          </div>
        </div>

        {selected.status === 'queued' || selected.status === 'processing' ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <Spinner className="size-6 text-primary" />
            {selected.status === 'queued' ? 'Waiting in the processing queue…' : 'The AI is reading this page…'}
          </div>
        ) : selected.content === null ? (
          <EmptyState
            className="flex-1"
            icon={selected.status === 'failed' ? AlertTriangle : PenLine}
            title={selected.status === 'failed' ? 'This page could not be processed' : 'This page has not been processed yet'}
            description={selected.status === 'failed' ? selected.error : ai ? 'Send it to the AI, or type the content yourself.' : 'Configure an AI provider in Settings to process it, or type the content yourself.'}
            action={
              <>
                <Button variant="primary" disabled={!ai} onClick={() => void process(false)}>
                  {selected.status === 'failed' ? <RefreshCw /> : <Play />} {selected.status === 'failed' ? 'Retry' : 'Process this page'}
                </Button>
                <Button onClick={() => void api('notes.updatePageContent', { pageId: selected.id, content: '' }).catch(notifyError)}>Write manually</Button>
              </>
            }
          />
        ) : (
          <PageEditor
            key={`${selected.id}:${revision}`}
            page={selected}
            pages={pages}
            checks={pageChecks}
            gaps={pageGaps}
            initialFind={findQuery}
            onRestore={() => setRestoreOpen(true)}
            onNavigate={onNavigate}
          />
        )}
      </section>

      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        title="Restore the AI transcription?"
        confirmLabel="Restore"
        description={`Your manual corrections on page ${index + 1} will be replaced by the text originally produced by the AI.`}
        onConfirm={async () => {
          await api('notes.resetPageContent', { pageId: selected.id })
          setRevision((value) => value + 1)
        }}
      />
    </div>
  )
}
