import { app, BrowserWindow, dialog, nativeTheme } from 'electron'
import { join } from 'node:path'
import { IPC_EVENT_CHANNEL } from '@shared/ipc'
import type { AppEvent } from '@shared/types'
import { bootstrap, type Runtime } from './bootstrap'
import { registerIpc } from './ipc'
import { denyPermissions, handleMediaProtocol, hardenWindow, registerMediaScheme, rendererEntry } from './security'

// Allows an isolated profile (used by automated tests and portable setups).
if (process.env.SCANTRA_USER_DATA) app.setPath('userData', process.env.SCANTRA_USER_DATA)

let mainWindow: BrowserWindow | null = null
let runtime: Runtime | null = null

const emit = (event: AppEvent): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_EVENT_CHANNEL, event)
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: 'Scantra AI',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1016' : '#f7f7fa',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true
    }
  })
  hardenWindow(mainWindow)
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))
  const entry = rendererEntry()
  if (entry.url) void mainWindow.loadURL(entry.url)
  else if (entry.file) void mainWindow.loadFile(entry.file)
}

registerMediaScheme()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    try {
      runtime = await bootstrap(emit)
    } catch (error) {
      dialog.showErrorBox(
        'Scantra AI could not start',
        'The local database or storage folder could not be opened. Check that the storage location is accessible, then start Scantra AI again.\n\n' +
          (error instanceof Error ? error.message : String(error))
      )
      app.exit(1)
      return
    }
    denyPermissions()
    handleMediaProtocol(runtime.services)
    registerIpc(runtime)
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => void runtime?.database.close().catch(() => undefined))
}
