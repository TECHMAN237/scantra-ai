import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import type { FieldType, SchemaField } from '@shared/types'
import { FIELD_TYPES } from '@shared/constants'
import { Button, Card, Field, Input } from '@/components/ui/primitives'
import { Select, Switch, Tooltip } from '@/components/ui/overlays'

const TYPE_OPTIONS = FIELD_TYPES.map((item) => ({ value: item.type, label: item.label }))
const MAX_OPTIONS = 60

export const fieldHasOptions = (type: FieldType): boolean => FIELD_TYPES.some((item) => item.type === type && item.hasOptions)

function OptionsEditor({ options, onChange }: { options: string[]; onChange: (options: string[]) => void }) {
  const update = (index: number, value: string) => onChange(options.map((option, position) => (position === index ? value : option)))
  const add = () => options.length < MAX_OPTIONS && onChange([...options, ''])

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-foreground">Options</span>
      {options.length === 0 && <p className="text-xs text-muted-foreground">No option yet. Choice fields need at least two.</p>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {options.map((option, index) => (
          <div key={index} className="flex items-center gap-1">
            <Input
              value={option}
              onChange={(event) => update(index, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && index === options.length - 1 && option.trim()) add()
              }}
              maxLength={200}
              placeholder={`Option ${index + 1}`}
              aria-label={`Option ${index + 1}`}
              className="h-8"
              autoFocus={option === '' && index === options.length - 1}
            />
            <Tooltip label="Remove option">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove option ${index + 1}`}
                onClick={() => onChange(options.filter((_, position) => position !== index))}
              >
                <X />
              </Button>
            </Tooltip>
          </div>
        ))}
      </div>
      <div>
        <Button size="sm" variant="ghost" onClick={add} disabled={options.length >= MAX_OPTIONS}>
          <Plus /> Add option
        </Button>
      </div>
    </div>
  )
}

/** Editor for one field of the questionnaire schema. All edits go to the parent's draft. */
export function SchemaFieldCard({
  field,
  index,
  total,
  savedKey,
  autoFocus,
  onChange,
  onLabelChange,
  onKeyChange,
  onMove,
  onDelete
}: {
  field: SchemaField
  index: number
  total: number
  /** Identifier under which this field is currently saved, or null for a field that was never saved. */
  savedKey: string | null
  autoFocus: boolean
  onChange: (patch: Partial<SchemaField>) => void
  onLabelChange: (label: string) => void
  onKeyChange: (key: string) => void
  onMove: (direction: -1 | 1) => void
  onDelete: () => void
}) {
  const keyValid = /^[a-z][a-z0-9_]*$/.test(field.key)
  const keyChanged = savedKey !== null && savedKey !== field.key

  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <div className="mt-6 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground tabular-nums">
          {index + 1}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_150px] gap-3">
            <Field label="Label" htmlFor={`${field.id}-label`}>
              <Input
                id={`${field.id}-label`}
                value={field.label}
                onChange={(event) => onLabelChange(event.target.value)}
                maxLength={200}
                placeholder="Question or field name as printed on the form"
                autoFocus={autoFocus}
              />
            </Field>
            <Field
              label="Identifier"
              htmlFor={`${field.id}-key`}
              error={keyValid ? null : 'Lowercase letters, digits and underscores; starts with a letter.'}
              hint={keyChanged ? `Saved as "${savedKey}". Values already extracted under that identifier will no longer appear.` : undefined}
            >
              <Input
                id={`${field.id}-key`}
                value={field.key}
                onChange={(event) => onKeyChange(event.target.value)}
                maxLength={60}
                spellCheck={false}
                className="font-mono text-[13px]"
              />
            </Field>
            <Field label="Type" htmlFor={`${field.id}-type`}>
              <Select id={`${field.id}-type`} value={field.type} onValueChange={(type) => onChange({ type })} options={TYPE_OPTIONS} />
            </Field>
          </div>
          <Field label="Description" htmlFor={`${field.id}-description`} hint="Optional hint that helps the AI find or interpret this answer.">
            <Input
              id={`${field.id}-description`}
              value={field.description}
              onChange={(event) => onChange({ description: event.target.value })}
              maxLength={500}
            />
          </Field>
          {fieldHasOptions(field.type) && (
            <OptionsEditor options={field.options} onChange={(options) => onChange({ options })} />
          )}
          <div className="flex items-center gap-2">
            <Switch id={`${field.id}-required`} checked={field.required} onCheckedChange={(required) => onChange({ required })} />
            <label htmlFor={`${field.id}-required`} className="text-[13px] text-foreground">
              Required
            </label>
            <span className="text-xs text-muted-foreground">— records without a value are flagged as missing</span>
          </div>
        </div>
        <div className="mt-5 flex shrink-0 flex-col gap-0.5">
          <Tooltip label="Move up" side="left">
            <Button variant="ghost" size="icon-sm" aria-label="Move field up" disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp />
            </Button>
          </Tooltip>
          <Tooltip label="Move down" side="left">
            <Button variant="ghost" size="icon-sm" aria-label="Move field down" disabled={index === total - 1} onClick={() => onMove(1)}>
              <ArrowDown />
            </Button>
          </Tooltip>
          <Tooltip label="Delete field" side="left">
            <Button variant="destructive-ghost" size="icon-sm" aria-label="Delete field" onClick={onDelete}>
              <Trash2 />
            </Button>
          </Tooltip>
        </div>
      </div>
    </Card>
  )
}
