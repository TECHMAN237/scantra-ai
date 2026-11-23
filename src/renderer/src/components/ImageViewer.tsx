import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Maximize, RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { Button, Spinner } from './ui/primitives'
import { Tooltip } from './ui/overlays'
import { cn } from '@/lib/utils'

type Zoom = 'fit' | number

const STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]

/**
 * Displays a source image with zoom, fit-to-screen, actual-size and rotation controls.
 * The image file itself is never altered: rotation is applied only on screen.
 */
export function ImageViewer({
  src,
  alt,
  rotation = 0,
  onRotate,
  toolbarStart,
  className
}: {
  src: string
  alt: string
  rotation?: number
  onRotate?: () => void
  toolbarStart?: ReactNode
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [container, setContainer] = useState({ width: 0, height: 0 })
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState<Zoom>('fit')

  useLayoutEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setContainer({ width: entry.contentRect.width, height: entry.contentRect.height })
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setNatural(null)
    setFailed(false)
    setZoom('fit')
  }, [src])

  const sideways = rotation % 180 !== 0
  const rotated = natural ? { width: sideways ? natural.height : natural.width, height: sideways ? natural.width : natural.height } : null
  const fitScale = rotated && container.width > 0 ? Math.min((container.width - 32) / rotated.width, (container.height - 32) / rotated.height) : 1
  const scale = zoom === 'fit' ? Math.max(0.02, fitScale) : zoom

  const step = (direction: 1 | -1) => {
    const next = direction === 1 ? STEPS.find((value) => value > scale + 0.001) : [...STEPS].reverse().find((value) => value < scale - 0.001)
    if (next) setZoom(next)
  }

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex shrink-0 items-center gap-1 border-b border-border bg-card px-3 py-1.5">
        <div className="mr-auto flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">{toolbarStart}</div>
        <Tooltip label="Zoom out">
          <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Zoom out">
            <ZoomOut />
          </Button>
        </Tooltip>
        <span className="w-11 text-center text-xs tabular-nums text-muted-foreground">{Math.round(scale * 100)}%</span>
        <Tooltip label="Zoom in">
          <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Zoom in">
            <ZoomIn />
          </Button>
        </Tooltip>
        <Tooltip label="Fit to screen">
          <Button variant={zoom === 'fit' ? 'subtle' : 'ghost'} size="icon-sm" onClick={() => setZoom('fit')} aria-label="Fit to screen">
            <Maximize />
          </Button>
        </Tooltip>
        <Tooltip label="Actual size">
          <Button variant={zoom === 1 ? 'subtle' : 'ghost'} size="sm" className="px-1.5 text-xs" onClick={() => setZoom(1)}>
            1:1
          </Button>
        </Tooltip>
        {onRotate && (
          <Tooltip label="Rotate 90° clockwise">
            <Button variant="ghost" size="icon-sm" onClick={onRotate} aria-label="Rotate">
              <RotateCw />
            </Button>
          </Tooltip>
        )}
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-auto bg-canvas">
        {failed ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            This image could not be displayed. The stored file may be missing.
          </div>
        ) : (
          <div className="flex min-h-full min-w-full items-center justify-center p-4" style={{ width: 'max-content' }}>
            {!natural && <Spinner className="absolute top-1/2 left-1/2 -translate-1/2" />}
            <div
              className="relative shrink-0"
              style={rotated ? { width: rotated.width * scale, height: rotated.height * scale } : { width: 1, height: 1 }}
            >
              <img
                src={src}
                alt={alt}
                onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                onError={() => setFailed(true)}
                className={cn('absolute top-1/2 left-1/2 max-w-none rounded-sm bg-white shadow-lg transition-opacity', natural ? 'opacity-100' : 'opacity-0')}
                style={{
                  width: natural ? natural.width * scale : undefined,
                  height: natural ? natural.height * scale : undefined,
                  transform: `translate(-50%, -50%) rotate(${rotation}deg)`
                }}
              />
            </div>
          </div>
        )}
      </div>
      {natural && (
        <div className="shrink-0 border-t border-border bg-card px-3 py-1 text-right text-[11px] text-muted-foreground tabular-nums">
          {natural.width} × {natural.height} px
        </div>
      )}
    </div>
  )
}
