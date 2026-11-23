import { useCallback, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { DocumentPage, NotesProcessingOptions, PromptStageId } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { prepareFile } from '@/lib/files'

/** Queries of the notes workspace. Keys start with 'notes': the main process invalidates them after every change. */

export const useDocument = (id: string) => useQuery({ queryKey: ['notes', id], queryFn: () => api('notes.get', { id }) })

export const usePages = (documentId: string) =>
  useQuery({ queryKey: ['notes', documentId, 'pages'], queryFn: () => api('notes.pages', { documentId }) })

export const useVersions = (documentId: string) =>
  useQuery({ queryKey: ['notes', documentId, 'versions'], queryFn: () => api('notes.versions', { documentId }) })

export const useAnalysis = (documentId: string) =>
  useQuery({ queryKey: ['notes', documentId, 'analysis'], queryFn: () => api('notes.analysis', { documentId }) })

export const useGaps = (documentId: string) =>
  useQuery({ queryKey: ['notes', documentId, 'gaps'], queryFn: () => api('notes.gaps', { documentId }) })

export const useContentChecks = (documentId: string) =>
  useQuery({ queryKey: ['notes', documentId, 'checks'], queryFn: () => api('notes.contentChecks', { documentId }) })

/**
 * A prompt as the main process builds it. `options` previews unsaved processing options. The system instructions
 * only come back while developer access is unlocked.
 */
export const usePromptView = (documentId: string, stage: PromptStageId, pageId: string | undefined, options?: NotesProcessingOptions, enabled = true) =>
  useQuery({
    queryKey: ['notes', documentId, 'prompt', stage, pageId ?? null, options ?? null],
    queryFn: () => api('prompts.notes', { documentId, stage, pageId, options }),
    placeholderData: keepPreviousData,
    enabled
  })

/** Pipeline status, polled every two seconds while jobs are running for this document. */
export const usePipeline = (documentId: string) =>
  useQuery({
    queryKey: ['notes', documentId, 'pipeline'],
    queryFn: () => api('notes.pipelineStatus', { documentId }),
    refetchInterval: (query) => (query.state.data?.activeJobs.length ? 2000 : false)
  })

/** 0-based import index of each page: the order in which pages were added, regardless of the current order. */
export function importIndexes(pages: DocumentPage[]): Map<string, number> {
  const sorted = [...pages].sort((a, b) => a.createdAt - b.createdAt || a.position - b.position)
  return new Map(sorted.map((page, index) => [page.id, index]))
}

export interface ImportState {
  running: boolean
  done: number
  total: number
  current: string
  rejected: { name: string; reason: string }[]
  duplicates: number
}

const IDLE: ImportState = { running: false, done: 0, total: 0, current: '', rejected: [], duplicates: 0 }

/**
 * Imports chosen or dropped files into a document, one at a time so large batches never sit in memory together.
 * PDFs are expanded into one page per PDF page, and the original PDF is kept in the document's storage.
 */
export function usePageImport(documentId: string) {
  const [state, setState] = useState<ImportState>(IDLE)

  const importFiles = useCallback(
    async (files: File[], insertAt?: number) => {
      const rejected: ImportState['rejected'] = []
      let duplicates = 0
      let imported = 0
      let position = insertAt
      setState({ ...IDLE, running: true, total: files.length })

      const addPage = async (file: { name: string; data: Uint8Array; sourcePageNumber?: number }) => {
        const result = await api('notes.importPage', { documentId, file, insertAt: position })
        if (result.page) {
          imported++
          if (position !== undefined) position++
          if (result.page.duplicateKind) duplicates++
        } else {
          rejected.push({ name: file.name, reason: result.rejectedReason ?? 'This file could not be imported.' })
        }
      }

      for (let index = 0; index < files.length; index++) {
        const file = files[index]
        setState((previous) => ({ ...previous, done: index, current: file.name }))
        try {
          const prepared = await prepareFile(file, (done, total) =>
            setState((previous) => ({ ...previous, current: `${file.name} — rendering page ${done} of ${total}` }))
          )
          if (prepared.kind === 'image') {
            await addPage(prepared.file)
          } else {
            await api('notes.keepOriginal', { documentId, file: prepared.original })
            for (const page of prepared.pages) await addPage(page)
          }
        } catch (error) {
          rejected.push({ name: file.name, reason: errorMessage(error) })
        }
      }

      setState({ ...IDLE, rejected, duplicates })
      if (imported > 0) {
        toast.success(`${imported} page${imported === 1 ? '' : 's'} imported`, {
          description: duplicates ? `${duplicates} look like duplicates of existing pages — review them before processing.` : undefined
        })
      }
      if (rejected.length) {
        toast.error(`${rejected.length} file${rejected.length === 1 ? '' : 's'} could not be imported`, {
          description: 'See the details above the page list.'
        })
      }
    },
    [documentId]
  )

  const dismissRejected = useCallback(() => setState((previous) => ({ ...previous, rejected: [] })), [])
  return { state, importFiles, dismissRejected }
}
