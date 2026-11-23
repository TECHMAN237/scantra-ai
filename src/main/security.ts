import { app, net, protocol, session, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { MEDIA_SCHEME } from '@shared/ipc'
import type { Services } from '@core/application/services'

const devServerUrl = (): string | undefined => (app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL)

/** The application page: the dev server during development, the bundled file otherwise. */
export function rendererEntry(): { url?: string; file?: string } {
  const url = devServerUrl()
  return url ? { url } : { file: join(__dirname, '../renderer/index.html') }
}

function isAppUrl(url: string): boolean {
  const dev = devServerUrl()
  if (dev) return url.startsWith(dev)
  return url.startsWith(pathToFileURL(join(__dirname, '../renderer/')).href)
}

/** IPC is only accepted from the application's own top-level page. */
export function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  return !!frame && frame === event.sender.mainFrame && isAppUrl(frame.url)
}

/** Must run before the app is ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true } }
  ])
}

/**
 * Serves stored page images to the renderer. Images are addressed by database id, so the page
 * can never request an arbitrary file path.
 */
export function handleMediaProtocol(services: Services): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const id = decodeURIComponent(url.pathname.replace(/^\//, ''))
      let file: { path: string; mime: string }
      switch (url.hostname) {
        case 'page':
          file = await services.notes.pageFile(id, false)
          break
        case 'page-thumb':
          file = await services.notes.pageFile(id, true)
          break
        case 'form-page':
          file = await services.extraction.formPageFile(id, false)
          break
        case 'form-thumb':
          file = await services.extraction.formPageFile(id, true)
          break
        default:
          return new Response('Not found', { status: 404 })
      }
      const response = await net.fetch(pathToFileURL(file.path).href)
      return new Response(response.body, {
        status: response.status,
        headers: { 'content-type': file.mime, 'cache-control': 'no-cache' }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

/** Locks the window down: no new windows, no navigation away from the app, no device permissions. */
export function hardenWindow(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
}

export function denyPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
}
