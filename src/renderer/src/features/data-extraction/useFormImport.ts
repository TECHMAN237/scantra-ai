import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { IncomingFile } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { prepareFile } from '@/lib/files'
import { plural } from '@/lib/utils'

const MAX_PAGES_PER_FORM = 60
const MAX_NAME_LENGTH = 260

export interface RejectedFile {
  name: string
  reason: string
}

export interface ImportProgress {
  /** 1-based position of the form being imported. */
  current: number
  total: number
  detail: string | null
}

const isPdf = (file: File) => file.name.toLowerCase().endsWith('.pdf')
const byName = (a: File, b: File) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

/** One unit becomes one form: a single file, or several images combined into a multi-page form. */
function toUnits(files: File[], combineImages: boolean): File[][] {
  const images = files.filter((file) => !isPdf(file))
  if (!combineImages || images.length < 2) return files.map((file) => [file])
  return [[...images].sort(byName), ...files.filter(isPdf).map((file) => [file])]
}

/**
 * Imports chosen files as forms, one form at a time so only one form's bytes are held in memory.
 * Files the app or the main process refuses are collected with the reason given.
 */
export function useFormImport(projectId: string) {
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [rejected, setRejected] = useState<RejectedFile[]>([])
  const running = useRef(false)

  const importFiles = useCallback(
    async (files: File[], combineImages: boolean) => {
      if (running.current || files.length === 0) return
      running.current = true
      const units = toUnits(files, combineImages)
      const refused: RejectedFile[] = []
      let imported = 0
      let duplicates = 0

      const send = async (name: string, pages: IncomingFile[], original?: IncomingFile) => {
        if (pages.length > MAX_PAGES_PER_FORM) {
          refused.push({ name, reason: `A form can have at most ${MAX_PAGES_PER_FORM} pages; this one has ${pages.length}.` })
          return
        }
        const result = await api('extraction.importForm', { projectId, name: name.slice(0, MAX_NAME_LENGTH), pages, original })
        if (result.form) {
          imported++
          if (result.form.duplicateOfFormId) duplicates++
        } else {
          refused.push({ name, reason: result.rejectedReason ?? 'This file was refused.' })
        }
      }

      for (let index = 0; index < units.length; index++) {
        const unit = units[index]
        const step = { current: index + 1, total: units.length }
        setProgress({ ...step, detail: unit.length > 1 ? `${unit.length} images combined into one form` : unit[0].name })
        try {
          if (unit.length === 1) {
            const file = unit[0]
            const prepared = await prepareFile(file, (done, total) =>
              setProgress({ ...step, detail: `${file.name} — rendering page ${done} of ${total}` })
            )
            if (prepared.kind === 'image') await send(file.name, [prepared.file])
            else await send(file.name, prepared.pages, prepared.original)
          } else {
            const pages: IncomingFile[] = []
            let failed = false
            for (const file of unit) {
              try {
                const prepared = await prepareFile(file)
                if (prepared.kind === 'image') pages.push(prepared.file)
              } catch (error) {
                failed = true
                refused.push({ name: file.name, reason: errorMessage(error) })
              }
            }
            const name = `${unit[0].name.replace(/\.[a-z0-9]+$/i, '')} (${unit.length} pages)`
            if (failed) refused.push({ name, reason: 'The combined form was not imported because one of its images was refused.' })
            else await send(name, pages)
          }
        } catch (error) {
          refused.push({ name: unit.length === 1 ? unit[0].name : `Combined form (${unit.length} images)`, reason: errorMessage(error) })
        }
      }

      running.current = false
      setProgress(null)
      setRejected((previous) => [...previous, ...refused])
      if (imported > 0) {
        toast.success(`${plural(imported, 'form')} imported`, {
          description: duplicates > 0 ? `${plural(duplicates, 'form')} may be a duplicate of a form already in this project.` : undefined
        })
      }
      if (refused.length > 0) toast.warning(`${plural(refused.length, 'file')} could not be imported`)
    },
    [projectId]
  )

  return { importFiles, progress, rejected, dismissRejected: () => setRejected([]) }
}
