import { useEffect, useState, type FormEvent } from 'react'
import type { ExtractionProject } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { Button, Field, Input, Textarea } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/overlays'

/**
 * Creates a project, or edits the name and description of an existing one when `project` is given.
 * `onSaved` receives the project as stored by the main process.
 */
export function ProjectDialog({
  open,
  onOpenChange,
  project,
  onSaved
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  project?: ExtractionProject
  onSaved: (project: ExtractionProject) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(project?.name ?? '')
    setDescription(project?.description ?? '')
  }, [open, project])

  const trimmed = name.trim()
  const unchanged = project !== undefined && trimmed === project.name && description === project.description
  const canSubmit = trimmed.length > 0 && !unchanged && !busy
  const formId = project ? 'project-edit-form' : 'project-create-form'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    try {
      const saved = project
        ? await api('extraction.update', { id: project.id, name: trimmed, description })
        : await api('extraction.create', { name: trimmed, description })
      onOpenChange(false)
      onSaved(saved)
    } catch (error) {
      notifyError(error, project ? 'The project could not be updated' : 'The project could not be created')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={project ? 'Rename project' : 'New extraction project'}
      description={
        project
          ? 'Change the name and description of this project.'
          : 'A project groups one questionnaire, its filled-in forms and the extracted records.'
      }
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy} disabled={!canSubmit}>
            {project ? 'Save' : 'Create project'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name" htmlFor={`${formId}-name`}>
          <Input
            id={`${formId}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            placeholder="e.g. Household survey 2026"
            autoFocus
          />
        </Field>
        <Field label="Description" htmlFor={`${formId}-description`} hint="Optional. Shown in the project list.">
          <Textarea
            id={`${formId}-description`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={1000}
            rows={3}
          />
        </Field>
      </form>
    </Dialog>
  )
}
