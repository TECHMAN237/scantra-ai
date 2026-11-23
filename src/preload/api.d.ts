import type { ChannelName } from '@shared/ipc'
import type { AppEvent } from '@shared/types'
import type { IpcResult } from '@shared/errors'

declare global {
  interface Window {
    scantra: {
      call: Record<ChannelName, (input?: unknown) => Promise<IpcResult<unknown>>>
      onEvent(listener: (event: AppEvent) => void): () => void
    }
  }
}

export {}
