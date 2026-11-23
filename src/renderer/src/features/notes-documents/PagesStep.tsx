import { useEffect, useMemo, useState } from 'react'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy } from '@dnd-kit/sortable'
import { ArrowRight, ChevronDown, Plus, Replace, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentPage, NotesDocument } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { api, errorMessage, notifyError } from '@/lib/api'
import { prepareFile } from '@/lib/files'
import { formatBytes, plural } from '@/lib/utils'
import { Badge, Button, Progress } from '@/components/ui/primitives'
import { ConfirmDialog, Menu, MenuItem } from '@/components/ui/overlays'
import { DropArea, Dropzone, useFilePicker } from '@/components/Dropzone'
import { ImageViewer } from '@/components/ImageViewer'
import { usePageImport } from './hooks'
import { LockToggle, RejectedList, SortablePage } from './PageCard'

/** Step 1: import pages, put them in order, rotate, replace, lock or remove them. */
export function PagesStep({ document, pages, onContinue }: { document: NotesDocument; pages: DocumentPage[]; onContinue: () => void }) {
  const { state, importFiles, dismissRejected } = usePageImport(document.id)
  const [order, setOrder] = useState<string[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [insertAt, setInsertAt] = useState<number | undefined>(undefined)
  const [toDelete, setToDelete] = useState<DocumentPage | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  // While a reorder is being saved, show the order the user just chose.
  const ordered = useMemo(() => {
    if (!order) return pages
    const byId = new Map(pages.map((page) => [page.id, page]))
    const result = order.map((id) => byId.get(id)).filter((page): page is DocumentPage => !!page)
    return result.length === pages.length ? result : pages
  }, [order, pages])

  useEffect(() => setOrder(null), [pages])

  const selected = ordered.find((page) => page.id === selectedId) ?? ordered[0] ?? null
  const selectedIndex = selected ? ordered.indexOf(selected) : -1
  const duplicates = ordered.filter((page) => page.duplicateKind).length
  const analysed = ordered.filter((page) => page.analysis).length

  const addPicker = useFilePicker((files) => void importFiles(files, insertAt))
  const replacePicker = useFilePicker(async ([file]) => {
    if (!selected || !file) return
    try {
      const prepared = await prepareFile(file)
      const image = prepared.kind === 'image' ? prepared.file : prepared.pages[0]
      const result = await api('notes.replacePage', { pageId: selected.id, file: image })
      if (result.page) toast.success('Page replaced', { description: 'The previous image was kept in the document folder. Analyse and process the page again for the new image.' })
      else toast.error(result.rejectedReason ?? 'The page could not be replaced.')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }, false)

  const openAdd = (position: number | undefined) => {
    setInsertAt(position)
    // Let the state settle before the picker reads it.
    setTimeout(addPicker.open, 0)
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const ids = ordered.map((page) => page.id)
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
    setOrder(next)
    api('notes.reorderPages', { documentId: document.id, pageIds: next }).catch((error) => {
      setOrder(null)
      notifyError(error, 'The new order could not be saved')
    })
  }

  const rotate = () => {
    if (!selected) return
    const rotation = ((selected.rotation + 90) % 360) as 0 | 90 | 180 | 270
    api('notes.rotatePage', { pageId: selected.id, rotation }).catch(notifyError)
  }

  if (pages.length === 0 && !state.running) {
    return (
      <div className="mx-auto max-w-2xl px-7 py-10">
        <Dropzone onFiles={(files) => void importFiles(files)} title="Import the pages of your notes" />
        <RejectedList rejected={state.rejected} onDismiss={dismissRejected} />
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Photos and scans are copied into Scantra AI’s storage. Your original files are never modified.
        </p>
      </div>
    )
  }

  return (
    <DropArea onFiles={(files) => void importFiles(files)} disabled={state.running} className="flex h-full">
      {addPicker.input}
      {replacePicker.input}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-5 py-2.5">
          <Menu
            align="start"
            trigger={
              <Button variant="primary" size="sm" disabled={state.running}>
                <Plus /> Add pages <ChevronDown />
              </Button>
            }
          >
            <MenuItem onSelect={() => openAdd(undefined)}>At the end</MenuItem>
            <MenuItem onSelect={() => openAdd(0)}>At the beginning</MenuItem>
            <MenuItem disabled={!selected} onSelect={() => openAdd(selectedIndex + 1)}>
              After page {selectedIndex + 1}
            </MenuItem>
          </Menu>
          <span className="text-xs text-muted-foreground">
            {plural(ordered.length, 'page')} · drag to reorder · {analysed} analysed{duplicates > 0 && ` · ${plural(duplicates, 'possible duplicate')}`}
          </span>
          <Button variant="primary" size="sm" className="ml-auto" onClick={onContinue} disabled={state.running}>
            Continue <ArrowRight />
          </Button>
        </div>

        {state.running && (
          <div className="shrink-0 border-b border-border bg-accent/50 px-5 py-2.5">
            <div className="mb-1.5 flex justify-between text-xs text-accent-foreground">
              <span className="truncate">Importing {state.current}</span>
              <span className="tabular-nums">
                {state.done + 1} / {state.total}
              </span>
            </div>
            <Progress value={state.total ? state.done / state.total : 0} />
          </div>
        )}
        <div className="px-5">
          <RejectedList rejected={state.rejected} onDismiss={dismissRejected} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={ordered.map((page) => page.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3">
                {ordered.map((page, index) => (
                  <SortablePage key={page.id} page={page} index={index} selected={page.id === selected?.id} onSelect={() => setSelectedId(page.id)} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      </div>

      {selected && (
        <aside className="flex w-[44%] max-w-[620px] min-w-[340px] shrink-0 flex-col border-l border-border bg-card">
          <ImageViewer
            className="min-h-0 flex-1"
            src={mediaUrl('page', selected.id, selected.updatedAt)}
            alt={`Page ${selectedIndex + 1}`}
            rotation={selected.rotation}
            onRotate={rotate}
            toolbarStart={
              <span className="truncate">
                <span className="font-medium text-foreground">Page {selectedIndex + 1}</span> · {selected.originalFileName}
              </span>
            }
          />
          {selected.analysis && (
            <div className="shrink-0 border-t border-border px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="primary">Analysed</Badge>
                <span className="truncate font-medium text-foreground">{selected.analysis.topic}</span>
                {selected.analysis.detectedPageNumber !== null && <Badge>Page number on page: {selected.analysis.detectedPageNumber}</Badge>}
              </div>
              {selected.analysis.summary && <p className="mt-1 line-clamp-2 text-muted-foreground">{selected.analysis.summary}</p>}
            </div>
          )}
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
            <span className="mr-auto text-xs text-muted-foreground">
              {formatBytes(selected.size)}
              {selected.sourcePageNumber ? ` · PDF page ${selected.sourcePageNumber}` : ''}
              {selected.duplicateKind ? ` · ${selected.duplicateKind === 'exact' ? 'identical to' : 'similar to'} another page` : ''}
            </span>
            <LockToggle page={selected} size="icon" />
            <Button size="sm" onClick={replacePicker.open}>
              <Replace /> Replace
            </Button>
            <Button size="sm" variant="destructive-ghost" onClick={() => setToDelete(selected)}>
              <Trash2 /> Remove
            </Button>
          </div>
        </aside>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Remove this page?"
        confirmLabel="Remove page"
        description={
          toDelete?.content
            ? 'The page image and its transcription will be deleted from this document. Existing exported versions are not changed.'
            : 'The page image will be deleted from this document. Your original file on disk is not affected.'
        }
        onConfirm={async () => {
          if (toDelete) await api('notes.deletePage', { pageId: toDelete.id }).catch(notifyError)
        }}
      />
    </DropArea>
  )
}
