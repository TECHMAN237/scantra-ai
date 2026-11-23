import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { UploadCloud } from 'lucide-react'
import { ACCEPT_ATTRIBUTE } from '@/lib/files'
import { cn } from '@/lib/utils'
import { Button } from './ui/primitives'

/** Hidden file input opened programmatically. Files stay in the page as File objects; no path is exposed. */
export function useFilePicker(onFiles: (files: File[]) => void, multiple = true) {
  const inputRef = useRef<HTMLInputElement>(null)
  const input = (
    <input
      ref={inputRef}
      type="file"
      accept={ACCEPT_ATTRIBUTE}
      multiple={multiple}
      className="hidden"
      onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) onFiles(files)
      }}
    />
  )
  return { input, open: () => inputRef.current?.click() }
}

/** Wraps content in a drop target that highlights while files are dragged over it. */
export function DropArea({
  onFiles,
  disabled,
  className,
  children
}: {
  onFiles: (files: File[]) => void
  disabled?: boolean
  className?: string
  children: ReactNode
}) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

  return (
    <div
      className={cn('relative', className)}
      onDragEnter={(event) => {
        if (disabled || !hasFiles(event)) return
        depth.current++
        setOver(true)
      }}
      onDragOver={(event) => {
        if (!disabled && hasFiles(event)) event.preventDefault()
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(event) => {
        if (disabled || !hasFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setOver(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length) onFiles(files)
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-accent/85 text-accent-foreground animate-overlay-in">
          <div className="flex items-center gap-2 text-sm font-medium">
            <UploadCloud className="size-5" /> Drop the files to import them
          </div>
        </div>
      )}
    </div>
  )
}

/** Large call-to-action shown when nothing has been imported yet. */
export function Dropzone({
  onFiles,
  title = 'Drag & drop your files here',
  hint = 'JPG, PNG, WEBP or PDF — up to 50 MB per file',
  disabled
}: {
  onFiles: (files: File[]) => void
  title?: string
  hint?: string
  disabled?: boolean
}) {
  const picker = useFilePicker(onFiles)
  return (
    <DropArea onFiles={onFiles} disabled={disabled}>
      {picker.input}
      <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-input bg-card px-6 py-12 text-center">
        <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-accent text-accent-foreground">
          <UploadCloud className="size-6" />
        </div>
        <p className="text-[15px] font-semibold text-foreground">{title}</p>
        <p className="mt-1 text-[13px] text-muted-foreground">{hint}</p>
        <Button variant="primary" className="mt-4" onClick={picker.open} disabled={disabled}>
          Browse files
        </Button>
      </div>
    </DropArea>
  )
}
