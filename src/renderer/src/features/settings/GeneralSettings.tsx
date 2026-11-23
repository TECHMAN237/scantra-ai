import type { ReactNode } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import type { GeneralSettings as GeneralSettingsData, PdfFont, PdfPageSize, ThemeSetting } from '@shared/types'
import { LANGUAGES, PDF_FONTS } from '@shared/constants'
import { api, errorMessage, notifyError, queryClient } from '@/lib/api'
import { useGeneralSettings } from '@/lib/queries'
import { Card, CardHeader, ErrorState, Skeleton } from '@/components/ui/primitives'
import { Select, Switch } from '@/components/ui/overlays'
import { NumberInput, Segmented, SettingRow } from './controls'

const QUERY_KEY = ['settings', 'general']

const THEME_OPTIONS: { value: ThemeSetting; label: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <Sun /> },
  { value: 'dark', label: 'Dark', icon: <Moon /> },
  { value: 'system', label: 'System', icon: <Monitor /> }
]

const EXPORT_OPTIONS: { value: GeneralSettingsData['defaultExportFormat']; label: string }[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'xlsx', label: 'Excel' }
]

const PAGE_SIZE_OPTIONS: { value: PdfPageSize; label: string }[] = [
  { value: 'A4', label: 'A4' },
  { value: 'Letter', label: 'Letter' }
]

const FONT_OPTIONS: { value: PdfFont; label: string }[] = PDF_FONTS.map((font) => ({ value: font, label: font }))
const LANGUAGE_OPTIONS = LANGUAGES.map((language) => ({ value: language.code, label: language.label }))

export function GeneralSettings() {
  const query = useGeneralSettings()

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    )
  }
  if (query.error || !query.data) {
    return (
      <div className="-m-6">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    )
  }

  const settings = query.data

  /** Saves the complete settings object; the screen updates immediately and reloads the stored values if saving fails. */
  const save = (next: GeneralSettingsData) => {
    queryClient.setQueryData(QUERY_KEY, next)
    api('settings.setGeneral', next).catch((error: unknown) => {
      notifyError(error, 'The setting could not be saved')
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    })
  }
  const savePdf = (patch: Partial<GeneralSettingsData['defaultPdf']>) => save({ ...settings, defaultPdf: { ...settings.defaultPdf, ...patch } })

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Appearance" />
        <SettingRow label="Theme" description="System follows the Windows light or dark setting.">
          <Segmented aria-label="Theme" value={settings.theme} onChange={(theme) => save({ ...settings, theme })} options={THEME_OPTIONS} />
        </SettingRow>
        <SettingRow label="Interface language" description="The interface is available in English only in this version.">
          <span className="text-[13px] text-muted-foreground">English</span>
        </SettingRow>
      </Card>

      <Card>
        <CardHeader title="Defaults" description="Applied when you create a new document or export records. Existing documents keep their own settings." />
        <SettingRow
          label="Default document language"
          description="The language your handwritten notes are written in. This does not change the interface language."
          htmlFor="general-language"
        >
          <Select
            id="general-language"
            className="w-52"
            value={settings.defaultLanguage}
            onValueChange={(defaultLanguage) => save({ ...settings, defaultLanguage })}
            options={LANGUAGE_OPTIONS}
          />
        </SettingRow>
        <SettingRow label="Default export format" description="Used when exporting the records of a data extraction project.">
          <Segmented
            aria-label="Default export format"
            value={settings.defaultExportFormat}
            onChange={(defaultExportFormat) => save({ ...settings, defaultExportFormat })}
            options={EXPORT_OPTIONS}
          />
        </SettingRow>
      </Card>

      <Card>
        <CardHeader title="PDF options for new documents" description="Each document can still be adjusted individually before its PDF is generated." />
        <SettingRow label="Font" htmlFor="general-font">
          <Select id="general-font" className="w-52" value={settings.defaultPdf.font} onValueChange={(font) => savePdf({ font })} options={FONT_OPTIONS} />
        </SettingRow>
        <SettingRow label="Font size" description="Between 8 and 18 points." htmlFor="general-font-size">
          <NumberInput id="general-font-size" value={settings.defaultPdf.fontSize} min={8} max={18} unit="pt" onCommit={(fontSize) => savePdf({ fontSize })} />
        </SettingRow>
        <SettingRow label="Margin" description="Between 10 and 40 millimetres on every side." htmlFor="general-margin">
          <NumberInput id="general-margin" value={settings.defaultPdf.marginMm} min={10} max={40} unit="mm" onCommit={(marginMm) => savePdf({ marginMm })} />
        </SettingRow>
        <SettingRow label="Page size">
          <Segmented aria-label="Page size" value={settings.defaultPdf.pageSize} onChange={(pageSize) => savePdf({ pageSize })} options={PAGE_SIZE_OPTIONS} />
        </SettingRow>
        <SettingRow label="Page numbers" description="Print the page number at the bottom of every page." htmlFor="general-page-numbers">
          <Switch id="general-page-numbers" checked={settings.defaultPdf.pageNumbers} onCheckedChange={(pageNumbers) => savePdf({ pageNumbers })} />
        </SettingRow>
      </Card>
    </div>
  )
}
