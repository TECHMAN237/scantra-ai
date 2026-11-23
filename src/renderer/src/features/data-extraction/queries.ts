import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** Queries of the Data Extraction feature. Every key starts with 'extraction', the scope the main process invalidates. */

export const projectKey = (projectId: string) => ['extraction', projectId] as const
export const formsKey = (projectId: string) => ['extraction', projectId, 'forms'] as const
export const recordsKey = (projectId: string) => ['extraction', projectId, 'records'] as const

export const useProjects = () => useQuery({ queryKey: ['extraction', 'list'], queryFn: () => api('extraction.list') })

export const useProject = (projectId: string) =>
  useQuery({ queryKey: projectKey(projectId), queryFn: () => api('extraction.get', { id: projectId }), enabled: projectId.length > 0 })

export const useForms = (projectId: string) =>
  useQuery({ queryKey: formsKey(projectId), queryFn: () => api('extraction.forms', { projectId }) })

export const useRecords = (projectId: string) =>
  useQuery({ queryKey: recordsKey(projectId), queryFn: () => api('extraction.records', { projectId }) })
