import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { CHANNEL_NAMES, IPC_EVENT_CHANNEL, IPC_INVOKE_PREFIX, type ChannelName } from '@shared/ipc'
import type { AppEvent } from '@shared/types'
import type { IpcResult } from '@shared/errors'

/**
 * The only bridge between the renderer and the main process.
 * It exposes one function per approved channel — there is no generic "invoke anything" entry point,
 * and no Node.js or Electron object is handed to the page.
 */
const call = {} as Record<ChannelName, (input?: unknown) => Promise<IpcResult<unknown>>>
for (const name of CHANNEL_NAMES) {
  call[name] = (input?: unknown) => ipcRenderer.invoke(IPC_INVOKE_PREFIX + name, input)
}

const bridge = {
  call: Object.freeze(call),
  /** Subscribes to application events pushed by the main process. Returns an unsubscribe function. */
  onEvent(listener: (event: AppEvent) => void): () => void {
    const handler = (_event: IpcRendererEvent, payload: AppEvent) => listener(payload)
    ipcRenderer.on(IPC_EVENT_CHANNEL, handler)
    return () => ipcRenderer.removeListener(IPC_EVENT_CHANNEL, handler)
  }
}

export type ScantraBridge = typeof bridge

contextBridge.exposeInMainWorld('scantra', bridge)
