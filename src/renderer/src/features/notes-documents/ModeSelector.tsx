import { Check } from 'lucide-react'
import type { DocumentKind, ProcessingMode } from '@shared/types'
import { DOCUMENT_KINDS, PROCESSING_MODES } from '@shared/constants'
import { cn } from '@/lib/utils'
import { Field } from '@/components/ui/primitives'
import { Select, Switch } from '@/components/ui/overlays'

export function OptionSwitch({
  id,
  label,
  description,
  checked,
  disabled,
  onChange
}: {
  id: string
  label: string
  description: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start gap-3">
      <label htmlFor={id} className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

/** Processing mode as selectable cards plus the document kind. Both are saved as soon as they change. */
export function ModeSelector({
  mode,
  documentKind,
  marginNotes,
  redrawDiagrams,
  disabled,
  onModeChange,
  onKindChange,
  onMarginNotesChange,
  onRedrawDiagramsChange
}: {
  mode: ProcessingMode
  documentKind: DocumentKind
  marginNotes: boolean
  redrawDiagrams: boolean
  disabled?: boolean
  onModeChange: (mode: ProcessingMode) => void
  onKindChange: (kind: DocumentKind) => void
  onMarginNotesChange: (enabled: boolean) => void
  onRedrawDiagramsChange: (enabled: boolean) => void
}) {
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Processing mode" className="grid grid-cols-2 gap-2">
        {PROCESSING_MODES.map((item) => {
          const active = item.mode === mode
          return (
            <button
              key={item.mode}
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onModeChange(item.mode)}
              className={cn(
                'relative rounded-lg border p-3 text-left transition-colors disabled:opacity-60',
                active ? 'border-primary bg-accent/60 ring-2 ring-primary/20' : 'border-border bg-card hover:border-input'
              )}
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                {item.title}
                {active && <Check className="ml-auto size-4 text-primary" />}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>
            </button>
          )
        })}
      </div>
      <Field label="Document kind" hint="Adds rules to the prompt, for example extra care for formulas and derivation steps.">
        <Select value={documentKind} disabled={disabled} onValueChange={onKindChange} options={DOCUMENT_KINDS.map((item) => ({ value: item.kind, label: item.label }))} />
      </Field>
      <OptionSwitch
        id="margin-notes"
        label="Summarise margin notes"
        description="Notes written on the sides, between lines or on sticky notes are kept out of the text and summarised at the end of each page."
        checked={marginNotes}
        disabled={disabled}
        onChange={onMarginNotesChange}
      />
      <OptionSwitch
        id="redraw-diagrams"
        label="Redraw diagrams"
        description="Diagrams, charts and figures seen on the page are redrawn as clean vector drawings in the document, instead of being left as a “to review” note."
        checked={redrawDiagrams}
        disabled={disabled}
        onChange={onRedrawDiagramsChange}
      />
    </div>
  )
}
