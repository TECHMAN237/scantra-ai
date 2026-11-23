import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FileStack, ListChecks, MoreHorizontal, Plus, Rows3, Table2, Trash2 } from 'lucide-react'
import type { ExtractionProject } from '@shared/types'
import { api, errorMessage, notifyError } from '@/lib/api'
import { formatRelative, plural } from '@/lib/utils'
import { Button, Card, EmptyState, ErrorState, Page, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, Menu, MenuItem } from '@/components/ui/overlays'
import { ProjectDialog } from './ProjectDialog'
import { useProjects } from './queries'

function ProjectCard({ project, onDelete }: { project: ExtractionProject; onDelete: () => void }) {
  return (
    <Card className="relative flex flex-col p-4 transition-colors hover:border-primary/50">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Table2 className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <Link
            to={`/extraction/${project.id}`}
            className="block truncate text-sm font-semibold text-foreground after:absolute after:inset-0 after:rounded-xl"
          >
            {project.name}
          </Link>
          <p className="mt-0.5 line-clamp-2 min-h-9 text-[13px] text-muted-foreground">
            {project.description.trim() || 'No description'}
          </p>
        </div>
        <div className="relative z-10">
          <Menu
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${project.name}`}>
                <MoreHorizontal />
              </Button>
            }
          >
            <MenuItem destructive onSelect={onDelete}>
              <Trash2 /> Delete project
            </MenuItem>
          </Menu>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <ListChecks className="size-3.5" /> {plural(project.fields.length, 'field')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <FileStack className="size-3.5" /> {plural(project.formCount, 'form')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Rows3 className="size-3.5" /> {plural(project.recordCount, 'record')}
        </span>
        <span className="ml-auto">Updated {formatRelative(project.updatedAt)}</span>
      </div>
    </Card>
  )
}

export function ProjectsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const projects = useProjects()
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ExtractionProject | null>(null)

  useEffect(() => {
    if (params.get('new') !== '1') return
    setCreateOpen(true)
    const next = new URLSearchParams(params)
    next.delete('new')
    setParams(next, { replace: true })
  }, [params, setParams])

  const deleteProject = async (project: ExtractionProject) => {
    try {
      await api('extraction.delete', { id: project.id })
    } catch (error) {
      notifyError(error, 'The project could not be deleted')
    }
  }

  const newButton = (
    <Button variant="primary" onClick={() => setCreateOpen(true)}>
      <Plus /> New project
    </Button>
  )

  return (
    <Page
      title="Data extraction projects"
      description="Turn filled-in paper forms into a structured dataset."
      actions={newButton}
    >
      {projects.isPending ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-[132px] rounded-xl" />
          ))}
        </div>
      ) : projects.isError ? (
        <ErrorState message={errorMessage(projects.error)} onRetry={() => void projects.refetch()} />
      ) : projects.data.length === 0 ? (
        <EmptyState
          icon={Table2}
          title="No extraction project yet"
          description="Create a project, describe the questionnaire fields, then import the filled-in forms to extract their answers."
          action={newButton}
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4">
          {projects.data.map((project) => (
            <ProjectCard key={project.id} project={project} onDelete={() => setDeleteTarget(project)} />
          ))}
        </div>
      )}

      <ProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={(project) => navigate(`/extraction/${project.id}?tab=schema`)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this project?"
        description={
          deleteTarget && (
            <>
              "{deleteTarget.name}" will be deleted with its questionnaire schema, {plural(deleteTarget.formCount, 'imported form')},{' '}
              {plural(deleteTarget.recordCount, 'extracted record')} and all stored files. This cannot be undone. Files already exported
              to your computer are not affected.
            </>
          )
        }
        confirmLabel="Delete project"
        onConfirm={() => (deleteTarget ? deleteProject(deleteTarget) : undefined)}
      />
    </Page>
  )
}
