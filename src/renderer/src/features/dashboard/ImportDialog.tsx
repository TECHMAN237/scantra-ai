import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, FileText, Plus, Table2, type LucideIcon } from 'lucide-react'
import { api, errorMessage } from '@/lib/api'
import { formatRelative, plural } from '@/lib/utils'
import { Button, ErrorState, Skeleton } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/overlays'

function Destination({ icon: Icon, title, detail, onSelect }: { icon: LucideIcon; title: string; detail: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-foreground">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="px-2.5 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h4>
      <div className="space-y-0.5">{children}</div>
    </section>
  )
}

/** Lets the user choose which document or project the imported files should go to. */
export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const notes = useQuery({ queryKey: ['notes', 'list'], queryFn: () => api('notes.list'), enabled: open })
  const projects = useQuery({ queryKey: ['extraction', 'list'], queryFn: () => api('extraction.list'), enabled: open })

  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }

  const loading = notes.isLoading || projects.isLoading
  const error = notes.error ?? projects.error
  const documents = notes.data ?? []
  const extractionProjects = projects.data ?? []
  const nothing = documents.length === 0 && extractionProjects.length === 0

  const createActions = (
    <>
      <Button size="sm" onClick={() => go('/notes?new=1')}>
        <Plus />
        New document
      </Button>
      <Button size="sm" onClick={() => go('/extraction?new=1')}>
        <Plus />
        New data extraction project
      </Button>
    </>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Import documents"
      description="Choose where the imported pages or forms should go. You will select the files on the next screen."
      footer={!loading && !error && !nothing ? createActions : undefined}
    >
      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
        </div>
      ) : error ? (
        <div className="-m-6">
          <ErrorState
            message={errorMessage(error)}
            onRetry={() => {
              void notes.refetch()
              void projects.refetch()
            }}
          />
        </div>
      ) : nothing ? (
        <div className="py-4 text-center">
          <p className="text-sm font-medium text-foreground">Nothing to import into yet</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
            Create a notes document for handwritten pages, or a data extraction project for paper forms. You can import files right after.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{createActions}</div>
        </div>
      ) : (
        <div className="space-y-5">
          {documents.length > 0 && (
            <Group title="Notes documents">
              {documents.map((document) => (
                <Destination
                  key={document.id}
                  icon={FileText}
                  title={document.title}
                  detail={`${plural(document.pageCount, 'page')} · updated ${formatRelative(document.updatedAt)}`}
                  onSelect={() => go(`/notes/${document.id}?step=pages`)}
                />
              ))}
            </Group>
          )}
          {extractionProjects.length > 0 && (
            <Group title="Data extraction projects">
              {extractionProjects.map((project) => (
                <Destination
                  key={project.id}
                  icon={Table2}
                  title={project.name}
                  detail={`${plural(project.formCount, 'form')} · updated ${formatRelative(project.updatedAt)}`}
                  onSelect={() => go(`/extraction/${project.id}?tab=forms`)}
                />
              ))}
            </Group>
          )}
        </div>
      )}
    </Dialog>
  )
}
