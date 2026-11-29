import { Check } from 'lucide-react'
import type { PdfFont, PdfSettings } from '@shared/types'
import { DOCUMENT_THEMES, PDF_FONTS } from '@shared/constants'
import { cn } from '@/lib/utils'
import { Field, Input } from '@/components/ui/primitives'
import { Select, Switch } from '@/components/ui/overlays'

function NumberField({ label, value, min, max, suffix, onChange }: { label: string; value: number; min: number; max: number; suffix: string; onChange: (value: number) => void }) {
  return (
    <Field label={label}>
      <div className="relative">
        <Input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(event) => {
            const next = Number(event.target.value)
            if (Number.isFinite(next) && next >= min && next <= max) onChange(next)
          }}
          className="pr-9"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>
      </div>
    </Field>
  )
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-[13px] text-foreground">
      {label}
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  )
}

/** Layout settings shared by the PDF and Word exports. Every change is persisted by the parent (debounced). */
export function ExportSettings({ settings, documentTitle, onChange }: { settings: PdfSettings; documentTitle: string; onChange: (patch: Partial<PdfSettings>) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-foreground">Theme</div>
        <div role="radiogroup" aria-label="Document theme" className="grid grid-cols-2 gap-2">
          {DOCUMENT_THEMES.map((item) => {
            const active = item.theme === settings.theme
            return (
              <button
                key={item.theme}
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ theme: item.theme })}
                className={cn('rounded-lg border p-2.5 text-left transition-colors', active ? 'border-primary bg-accent/60 ring-2 ring-primary/20' : 'border-border bg-card hover:border-input')}
              >
                <div className="flex items-center gap-1 text-[13px] font-medium text-foreground">
                  {item.label}
                  {active && <Check className="ml-auto size-3.5 text-primary" />}
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{item.description}</p>
              </button>
            )
          })}
        </div>
      </div>
      <Field label="Document title">
        <Input value={settings.title} onChange={(event) => onChange({ title: event.target.value })} placeholder={documentTitle} maxLength={200} />
      </Field>
      <Field label="Author" hint="Optional — shown on the cover page.">
        <Input value={settings.author} onChange={(event) => onChange({ author: event.target.value })} maxLength={120} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Font">
          <Select value={settings.font} onValueChange={(font: PdfFont) => onChange({ font })} options={PDF_FONTS.map((font) => ({ value: font, label: font }))} />
        </Field>
        <NumberField label="Font size" value={settings.fontSize} min={8} max={18} suffix="pt" onChange={(fontSize) => onChange({ fontSize })} />
        <Field label="Page size">
          <Select
            value={settings.pageSize}
            onValueChange={(pageSize) => onChange({ pageSize })}
            options={[
              { value: 'A4', label: 'A4' },
              { value: 'Letter', label: 'Letter' }
            ]}
          />
        </Field>
        <NumberField label="Margins" value={settings.marginMm} min={10} max={40} suffix="mm" onChange={(marginMm) => onChange({ marginMm })} />
      </div>
      <Field label="Page layout">
        <Select
          value={settings.orientation}
          onValueChange={(orientation) => onChange({ orientation })}
          options={[
            { value: 'portrait', label: 'Portrait' },
            { value: 'landscape', label: 'Landscape' }
          ]}
        />
      </Field>
      <div className="space-y-2.5 rounded-lg border border-border bg-card px-3 py-2.5">
        <SwitchRow label="Page numbers" checked={settings.pageNumbers} onChange={(pageNumbers) => onChange({ pageNumbers })} />
        <SwitchRow label="Cover page" checked={settings.coverPage} onChange={(coverPage) => onChange({ coverPage })} />
        <SwitchRow label="Table of contents" checked={settings.tableOfContents} onChange={(tableOfContents) => onChange({ tableOfContents })} />
        <SwitchRow label="Number equations" checked={settings.numberEquations} onChange={(numberEquations) => onChange({ numberEquations })} />
        <SwitchRow label="Running header" checked={settings.showHeader} onChange={(showHeader) => onChange({ showHeader })} />
        {settings.showHeader && (
          <Input value={settings.headerText} onChange={(event) => onChange({ headerText: event.target.value })} placeholder={settings.title || documentTitle} maxLength={120} aria-label="Header text" />
        )}
      </div>
    </div>
  )
}
