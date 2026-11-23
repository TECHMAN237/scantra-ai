import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertTriangle, ListChecks, Plus, RotateCcw, Save } from 'lucide-react'
import type { ExtractionProject, SchemaField } from '@shared/types'
import { slugifyKey, validateSchema } from '@core/extraction/validation'
import { api, notifyError } from '@/lib/api'
import { plural } from '@/lib/utils'
import { Badge, Button, Card, CardHeader, EmptyState, Textarea } from '@/components/ui/primitives'
import { PromptPreview } from './PromptPreview'
import { SchemaFieldCard, fieldHasOptions } from './SchemaFieldCard'
import { projectKey } from './queries'

const MAX_FIELDS = 300

const snapshot = (fields: SchemaField[], customInstructions: string): string =>
  JSON.stringify([
    fields.map((field) => [field.id, field.key, field.label, field.type, field.required, field.description, field.options]),
    customInstructions
  ])

/** What is actually sent on save: trimmed text, no blank options, no options on non-choice fields. */
const cleanFields = (fields: SchemaField[]): SchemaField[] =>
  fields.map((field) => ({
    ...field,
    label: field.label.trim(),
    description: field.description.trim(),
    options: fieldHasOptions(field.type) ? field.options.map((option) => option.trim()).filter(Boolean) : []
  }))

export function SchemaTab({ project, onDirtyChange }: { project: ExtractionProject; onDirtyChange: (dirty: boolean) => void }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<SchemaField[]>(project.fields)
  const [instructions, setInstructions] = useState(project.customInstructions)
  // Fields added in this session whose identifier still follows the label.
  const [autoKeyIds, setAutoKeyIds] = useState<ReadonlySet<string>>(new Set())
  const [lastAddedId, setLastAddedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const saved = useMemo(() => snapshot(project.fields, project.customInstructions), [project.fields, project.customInstructions])
  const dirty = snapshot(draft, instructions) !== saved
  const problems = useMemo(() => validateSchema(draft), [draft])
  const savedKeys = useMemo(() => new Map(project.fields.map((field) => [field.id, field.key])), [project.fields])

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])

  const patchField = (id: string, patch: Partial<SchemaField>) =>
    setDraft((fields) => fields.map((field) => (field.id === id ? { ...field, ...patch } : field)))

  const changeLabel = (id: string, label: string) =>
    setDraft((fields) =>
      fields.map((field) => {
        if (field.id !== id) return field
        if (!autoKeyIds.has(id)) return { ...field, label }
        const otherKeys = fields.filter((other) => other.id !== id).map((other) => other.key)
        return { ...field, label, key: slugifyKey(label, otherKeys) }
      })
    )

  const changeKey = (id: string, key: string) => {
    setAutoKeyIds((ids) => new Set([...ids].filter((item) => item !== id)))
    patchField(id, { key })
  }

  const addField = () => {
    const id = crypto.randomUUID()
    setDraft((fields) => [
      ...fields,
      { id, key: slugifyKey('', fields.map((field) => field.key)), label: '', type: 'text', required: false, description: '', options: [] }
    ])
    setAutoKeyIds((ids) => new Set([...ids, id]))
    setLastAddedId(id)
  }

  const moveField = (index: number, direction: -1 | 1) =>
    setDraft((fields) => {
      const target = index + direction
      if (target < 0 || target >= fields.length) return fields
      const next = [...fields]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })

  const discard = () => {
    setDraft(project.fields)
    setInstructions(project.customInstructions)
    setAutoKeyIds(new Set())
    setLastAddedId(null)
  }

  const save = async () => {
    setSaving(true)
    try {
      const updated = await api('extraction.update', { id: project.id, fields: cleanFields(draft), customInstructions: instructions })
      queryClient.setQueryData(projectKey(project.id), updated)
      setDraft(updated.fields)
      setInstructions(updated.customInstructions)
      setAutoKeyIds(new Set())
      setLastAddedId(null)
      toast.success('Schema saved')
    } catch (error) {
      notifyError(error, 'The schema could not be saved')
    } finally {
      setSaving(false)
    }
  }

  const addButton = (
    <Button onClick={addField} disabled={draft.length >= MAX_FIELDS}>
      <Plus /> Add field
    </Button>
  )

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-7 py-2.5">
        <span className="text-[13px] text-muted-foreground">{plural(draft.length, 'field')}</span>
        {dirty && (
          <Badge tone="warning">
            <AlertTriangle /> Unsaved changes
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-2">
          {dirty && (
            <Button variant="ghost" onClick={discard} disabled={saving}>
              <RotateCcw /> Discard changes
            </Button>
          )}
          <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || problems.length > 0}>
            {!saving && <Save />} Save schema
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          {problems.length > 0 && (
            <div className="rounded-xl border border-destructive/30 bg-destructive-soft px-4 py-3 text-[13px] text-destructive" role="alert">
              <p className="font-medium">Fix {plural(problems.length, 'problem')} before saving</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {problems.map((problem, index) => (
                  <li key={index}>{problem}</li>
                ))}
              </ul>
            </div>
          )}

          {draft.length === 0 ? (
            <Card>
              <EmptyState
                icon={ListChecks}
                title="No fields yet"
                description="Describe the questionnaire: add one field for each answer that should be extracted from the forms."
                action={
                  <Button variant="primary" onClick={addField}>
                    <Plus /> Add the first field
                  </Button>
                }
              />
            </Card>
          ) : (
            <>
              {draft.map((field, index) => (
                <SchemaFieldCard
                  key={field.id}
                  field={field}
                  index={index}
                  total={draft.length}
                  savedKey={savedKeys.get(field.id) ?? null}
                  autoFocus={field.id === lastAddedId}
                  onChange={(patch) => patchField(field.id, patch)}
                  onLabelChange={(label) => changeLabel(field.id, label)}
                  onKeyChange={(key) => changeKey(field.id, key)}
                  onMove={(direction) => moveField(index, direction)}
                  onDelete={() => setDraft((fields) => fields.filter((item) => item.id !== field.id))}
                />
              ))}
              <div>{addButton}</div>
            </>
          )}

          <Card>
            <CardHeader
              title="Additional extraction instructions"
              description="Optional guidance added to the prompt for every form of this project."
            />
            <div className="px-5 pb-4">
              <Textarea
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
                maxLength={4000}
                rows={4}
                aria-label="Additional extraction instructions"
                placeholder="e.g. Dates are written day/month/year. Ignore anything written in the margins."
              />
              <p className="mt-1 text-right text-xs text-muted-foreground tabular-nums">{instructions.length} / 4000</p>
            </div>
          </Card>

          <PromptPreview projectName={project.name} fields={draft} customInstructions={instructions} />
        </div>
      </div>
    </>
  )
}
