import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { openPdf, renderPdfPage } from '@/lib/files'
import { Button, Spinner } from '@/components/ui/primitives'

const INITIAL_PAGES = 12
const ZOOM_MIN = 50
const ZOOM_MAX = 200
const ZOOM_STEP = 25

/**
 * Renders PDF bytes page by page onto canvases, with page navigation and zoom.
 * Long documents show their first pages, the rest on demand. Zoom only rescales the canvases on screen.
 */
export function PdfPreview({ data }: { data: Uint8Array }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [pageCount, setPageCount] = useState(0)
  const [limit, setLimit] = useState(INITIAL_PAGES)
  const [rendering, setRendering] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(100)
  const [current, setCurrent] = useState(1)
  const baseWidth = useRef(600)

  useEffect(() => {
    setLimit(INITIAL_PAGES)
    setCurrent(1)
  }, [data])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let cancelled = false
    let pdf: Awaited<ReturnType<typeof openPdf>> | null = null
    setRendering(true)
    setError(null)
    ;(async () => {
      try {
        pdf = await openPdf(data)
        if (cancelled) return
        setPageCount(pdf.numPages)
        const width = Math.min(900, Math.max(320, (scrollerRef.current?.clientWidth ?? 700) - 48))
        baseWidth.current = width
        const canvases: HTMLCanvasElement[] = []
        for (let number = 1; number <= Math.min(pdf.numPages, limit); number++) {
          const canvas = await renderPdfPage(pdf, number, width * Math.min(2, window.devicePixelRatio || 1) * 1.42)
          if (cancelled) return
          canvas.style.width = `${(width * zoom) / 100}px`
          canvas.style.height = 'auto'
          canvas.className = 'mx-auto block rounded-sm bg-white shadow-lg'
          canvas.dataset.page = String(number)
          canvases.push(canvas)
        }
        container.replaceChildren(...canvases)
      } catch {
        if (!cancelled) setError('The PDF preview could not be displayed.')
      } finally {
        if (!cancelled) setRendering(false)
        void pdf?.destroy()
      }
    })()
    return () => {
      cancelled = true
    }
    // Zoom is applied by the effect below without re-rendering the pages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, limit])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    for (const canvas of container.querySelectorAll('canvas')) canvas.style.width = `${(baseWidth.current * zoom) / 100}px`
  }, [zoom, rendering])

  const goTo = (number: number) => {
    const target = Math.max(1, Math.min(number, pageCount))
    if (target > limit) setLimit(pageCount)
    setCurrent(target)
    const canvas = containerRef.current?.querySelector<HTMLCanvasElement>(`canvas[data-page="${target}"]`)
    canvas?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  const onScroll = () => {
    const scroller = scrollerRef.current
    const container = containerRef.current
    if (!scroller || !container) return
    const top = scroller.getBoundingClientRect().top + scroller.clientHeight / 3
    let best = current
    for (const canvas of container.querySelectorAll<HTMLCanvasElement>('canvas')) {
      const rect = canvas.getBoundingClientRect()
      if (rect.top <= top) best = Number(canvas.dataset.page)
    }
    if (best !== current) setCurrent(best)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border bg-card px-3 py-1 text-xs text-muted-foreground">
        <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={current <= 1} onClick={() => goTo(current - 1)}>
          <ChevronLeft />
        </Button>
        <span className="w-20 text-center tabular-nums">
          {pageCount ? `${current} / ${pageCount}` : '—'}
        </span>
        <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={current >= pageCount} onClick={() => goTo(current + 1)}>
          <ChevronRight />
        </Button>
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom((value) => Math.max(ZOOM_MIN, value - ZOOM_STEP))}>
            <ZoomOut />
          </Button>
          <span className="w-11 text-center tabular-nums">{zoom}%</span>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom((value) => Math.min(ZOOM_MAX, value + ZOOM_STEP))}>
            <ZoomIn />
          </Button>
        </span>
      </div>
      <div ref={scrollerRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto bg-canvas">
        {rendering && (
          <div className="sticky top-3 z-10 mx-auto flex w-fit items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground shadow">
            <Spinner className="size-3.5" /> Rendering preview…
          </div>
        )}
        {error && <p className="p-8 text-center text-sm text-destructive">{error}</p>}
        <div ref={containerRef} className="space-y-5 px-6 py-6" style={{ width: 'max-content', minWidth: '100%' }} />
        {!rendering && pageCount > limit && (
          <div className="pb-8 text-center">
            <Button onClick={() => setLimit(pageCount)}>Show all {pageCount} pages</Button>
          </div>
        )}
      </div>
    </div>
  )
}
