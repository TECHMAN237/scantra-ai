import { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { ChannelInput, ChannelName, ChannelOutput } from '@shared/ipc'
import type { ErrorCode } from '@shared/errors'

/** An error returned by the main process, already phrased for the user. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

type Args<K extends ChannelName> = undefined extends ChannelInput<K> ? [input?: ChannelInput<K>] : [input: ChannelInput<K>]

/** Typed call to one of the approved main-process operations. */
export async function api<K extends ChannelName>(channel: K, ...args: Args<K>): Promise<ChannelOutput<K>> {
  const result = await window.scantra.call[channel](args[0])
  if (!result.ok) throw new ApiError(result.error.code, result.error.message)
  return result.data as ChannelOutput<K>
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.'

/** Shows a failure as a toast. Cancellations are not errors and stay silent. */
export function notifyError(error: unknown, title?: string): void {
  if (error instanceof ApiError && error.code === 'CANCELLED') return
  if (title) toast.error(title, { description: errorMessage(error) })
  else toast.error(errorMessage(error))
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: false, refetchOnWindowFocus: false },
    mutations: { retry: false }
  }
})

/**
 * Query keys always start with a scope ('notes', 'extraction', 'exports', 'settings', 'jobs', 'dashboard').
 * The main process announces every change, so screens refresh without manual invalidation.
 */
export function connectEvents(): () => void {
  return window.scantra.onEvent((event) => {
    if (event.type === 'job') {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      // Progress of a document's jobs reaches its screens as it happens (polling is only the fallback).
      if (event.job.module === 'notes') void queryClient.invalidateQueries({ queryKey: ['notes', event.job.parentId, 'pipeline'] })
    } else {
      void queryClient.invalidateQueries({ queryKey: [event.scope] })
    }
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  })
}
