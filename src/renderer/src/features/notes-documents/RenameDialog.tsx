import { useEffect, useState } from 'react'
import type { NotesDocument } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { Button, Field, Input, Textarea } from '@/components/ui/primitives'
import { Dialog } from '@/components/ui/overlays'

export function RenameDialog({ document, open, onOpenChange }: { document: NotesDocument; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [title, setTitle] = useState(document.title)
  const [description, setDescription] = useState(document.description)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) {
      setTitle(document.title)
      setDescription(document.description)
    }
  }, [open, document.title, document.description])

  const save = async () => {
    setBusy(true)
    try {
      await api('notes.update', { id: document.id, title: title.trim(), description: description.trim() })
      onOpenChange(false)
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Document details"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (title.trim()) void save()
        }}
      >
        <Field label="Title" htmlFor="rename-title">
          <Input id="rename-title" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
        </Field>
        <Field label="Description" htmlFor="rename-description">
          <Textarea id="rename-description" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} />
        </Field>
      </form>
    </Dialog>
  )
}
