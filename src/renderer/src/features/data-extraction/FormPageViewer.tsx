import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { FormDocument } from '@shared/types'
import { mediaUrl } from '@shared/ipc'
import { Button } from '@/components/ui/primitives'
import { Dialog, Tooltip } from '@/components/ui/overlays'
import { ImageViewer } from '@/components/ImageViewer'

/** The stored page images of one form, with previous/next page navigation. */
export function FormPageViewer({ form, className }: { form: FormDocument; className?: string }) {
  const [index, setIndex] = useState(0)
  useEffect(() => setIndex(0), [form.id])

  if (form.pages.length === 0) {
    return <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">This form has no stored page.</div>
  }
  const current = Math.min(index, form.pages.length - 1)
  const page = form.pages[current]

  return (
    <ImageViewer
      className={className}
      src={mediaUrl('form-page', page.id)}
      alt={`${form.originalFileName} — page ${current + 1}`}
      toolbarStart={
        <>
          <Tooltip label="Previous page">
            <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={current === 0} onClick={() => setIndex(current - 1)}>
              <ChevronLeft />
            </Button>
          </Tooltip>
          <span className="whitespace-nowrap tabular-nums">
            Page {current + 1} of {form.pages.length}
          </span>
          <Tooltip label="Next page">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next page"
              disabled={current >= form.pages.length - 1}
              onClick={() => setIndex(current + 1)}
            >
              <ChevronRight />
            </Button>
          </Tooltip>
        </>
      }
    />
  )
}

export function FormViewerDialog({ form, onClose }: { form: FormDocument | null; onClose: () => void }) {
  return (
    <Dialog open={form !== null} onOpenChange={(open) => !open && onClose()} title={form?.originalFileName ?? 'Form'} size="full">
      {form && <FormPageViewer form={form} className="h-full overflow-hidden rounded-lg border border-border" />}
    </Dialog>
  )
}
