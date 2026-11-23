import { useState, type KeyboardEvent } from 'react'
import type { FieldValue, SchemaField } from '@shared/types'
import { formatValue } from '@core/extraction/analytics'
import { isEmptyValue, isValidIsoDate } from '@core/extraction/validation'
import { cn } from '@/lib/utils'

interface EditorProps {
  field: SchemaField
  value: FieldValue | undefined
  /** Called only when the user actually changed the value. */
  onCommit: (value: FieldValue) => void
  onCancel: () => void
}

const controlClass =
  'w-full rounded-md border border-primary bg-card px-1.5 text-[13px] text-foreground ring-3 ring-primary/15 focus-visible:outline-none'

/** Value shown by a select when the stored value is not something the field type allows. */
const UNLISTED = '__scantra_unlisted__'

function TextEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const initial = field.type === 'date' ? (typeof value === 'string' && isValidIsoDate(value) ? value : '') : formatValue(value)
  const [draft, setDraft] = useState(initial)

  const finish = () => {
    const text = draft.trim()
    if (text === initial.trim()) onCancel()
    else onCommit(text === '' ? null : text)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      finish()
    }
  }

  if (field.type === 'long_text') {
    return (
      <textarea
        autoFocus
        rows={4}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={onKeyDown}
        onFocus={(event) => event.currentTarget.select()}
        aria-label={field.label}
        className={cn(controlClass, 'block resize-y py-1 leading-snug')}
      />
    )
  }
  return (
    <input
      autoFocus
      type={field.type === 'date' ? 'date' : 'text'}
      inputMode={field.type === 'number' ? 'decimal' : undefined}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={finish}
      onKeyDown={onKeyDown}
      onFocus={(event) => field.type !== 'date' && event.currentTarget.select()}
      aria-label={field.label}
      className={cn(controlClass, 'h-7', field.type === 'number' && 'text-right tabular-nums')}
    />
  )
}

function SelectEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const isBoolean = field.type === 'boolean' || field.type === 'checkbox'
  const options = isBoolean
    ? [
        { value: 'true', label: 'Yes' },
        { value: 'false', label: 'No' }
      ]
    : field.options.map((option) => ({ value: option, label: option }))
  const current = isEmptyValue(value) ? '' : isBoolean ? (typeof value === 'boolean' ? String(value) : UNLISTED) : formatValue(value)
  const listed = current === '' || options.some((option) => option.value === current)

  const choose = (next: string) => {
    if (next === '') onCommit(null)
    else if (isBoolean) onCommit(next === 'true')
    else onCommit(next)
  }

  return (
    <select
      autoFocus
      defaultValue={listed ? current : UNLISTED}
      onChange={(event) => choose(event.target.value)}
      onBlur={onCancel}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onCancel()
        }
      }}
      aria-label={field.label}
      className={cn(controlClass, 'h-7')}
    >
      {!listed && (
        <option value={UNLISTED} disabled>
          {formatValue(value)} (not allowed)
        </option>
      )}
      <option value="">(empty)</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function MultiChoiceEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const initial = Array.isArray(value) ? value : isEmptyValue(value) ? [] : [formatValue(value)]
  const choices = [...field.options, ...initial.filter((item) => !field.options.includes(item))]
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(initial))

  const finish = () => {
    const next = choices.filter((choice) => selected.has(choice))
    const unchanged = next.length === new Set(initial).size && initial.every((item) => selected.has(item))
    if (unchanged) onCancel()
    else onCommit(next.length ? next : null)
  }
  const toggle = (choice: string, checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous)
      if (checked) next.add(choice)
      else next.delete(choice)
      return next
    })

  return (
    // tabIndex keeps focus inside the group when a label is clicked, so the blur handler only fires on a real exit.
    <div
      tabIndex={-1}
      role="group"
      aria-label={field.label}
      className={cn(controlClass, 'flex flex-col gap-1 py-1.5')}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) finish()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onCancel()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          finish()
        }
      }}
    >
      {choices.length === 0 && <span className="text-xs text-muted-foreground">This field has no options.</span>}
      {choices.map((choice, index) => (
        <label key={choice} className="flex items-start gap-1.5 leading-snug">
          <input
            type="checkbox"
            autoFocus={index === 0}
            checked={selected.has(choice)}
            onChange={(event) => toggle(choice, event.target.checked)}
            className="mt-0.5 size-3.5 shrink-0 accent-primary"
          />
          <span className={cn('min-w-0 break-words', !field.options.includes(choice) && 'text-destructive')}>{choice}</span>
        </label>
      ))}
      <button type="button" onClick={finish} className="mt-0.5 self-end rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-accent">
        Done
      </button>
    </div>
  )
}

/** In-place editor matching the field type. Enter or leaving the control saves; Escape cancels. */
export function CellEditor(props: EditorProps) {
  switch (props.field.type) {
    case 'boolean':
    case 'checkbox':
    case 'single_choice':
      return <SelectEditor {...props} />
    case 'multiple_choice':
      return <MultiChoiceEditor {...props} />
    default:
      return <TextEditor {...props} />
  }
}
