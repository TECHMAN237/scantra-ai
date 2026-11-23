import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { cp, mkdir, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  ipcContract,
  IPC_INVOKE_PREFIX,
  type ChannelInput,
  type ChannelName,
  type ChannelOutput
} from '@shared/ipc'
import { AppError, toAppError, type IpcResult } from '@shared/errors'
import { safeFileName } from '@infra/storage/file-store'
import { buildExtractionPrompt } from '@core/processing/extraction-prompt'
import { systemPromptCatalog, toPromptView } from '@core/processing/prompt-view'
import type { Runtime } from './bootstrap'
import { writeLocalConfig } from './bootstrap'
import { isTrustedSender } from './security'

type Handler<K extends ChannelName> = (input: ChannelInput<K>, event: IpcMainInvokeEvent) => Promise<ChannelOutput<K>>
type Handlers = { [K in ChannelName]: Handler<K> }

async function openPath(path: string): Promise<void> {
  if (!existsSync(path)) throw new AppError('NOT_FOUND', 'This file no longer exists on disk.')
  const failure = await shell.openPath(path)
  if (failure) throw new AppError('STORAGE', 'Windows could not open this file. Check that an application is installed for this file type.', failure)
}

/** Builds the implementation of every channel declared in the IPC contract. */
function createHandlers(runtime: Runtime): Handlers {
  const { services, ctx } = runtime
  const { notes, pipeline, extraction, settings, queue, exports, developer } = services

  const exportVersion = async (versionId: string, destination?: string) => {
    const file = await notes.versionFile(versionId)
    return exports.create({
      name: `${file.documentTitle} v${file.version.versionNumber}`,
      type: file.version.format,
      module: 'notes',
      sourceId: file.version.documentId,
      sourceLabel: file.documentTitle,
      data: await notes.readVersionFile(versionId),
      destination
    })
  }

  return {
    'app.info': async () => ({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`
    }),
    'dashboard.get': () => services.dashboard(),

    'notes.list': () => notes.list(),
    'notes.get': ({ id }) => notes.get(id),
    'notes.create': (input) => notes.create(input),
    'notes.update': (input) => notes.update(input),
    'notes.delete': ({ id }) => notes.delete(id),
    'notes.pages': ({ documentId }) => notes.pages(documentId),
    'notes.importPage': ({ documentId, file, insertAt }) => notes.importPage(documentId, file, insertAt),
    'notes.keepOriginal': ({ documentId, file }) => notes.keepOriginal(documentId, file),
    'notes.reorderPages': ({ documentId, pageIds }) => notes.reorderPages(documentId, pageIds),
    'notes.rotatePage': ({ pageId, rotation }) => notes.rotatePage(pageId, rotation),
    'notes.deletePage': ({ pageId }) => notes.deletePage(pageId),
    'notes.replacePage': ({ pageId, file }) => notes.replacePage(pageId, file),
    'notes.updatePageContent': ({ pageId, content }) => notes.updatePageContent(pageId, content),
    'notes.resetPageContent': ({ pageId }) => notes.resetPageContent(pageId),
    'notes.process': ({ documentId, pageIds, reprocess }) => pipeline.process(documentId, pageIds, reprocess),
    'notes.analyze': ({ documentId, force }) => pipeline.analyze(documentId, force),
    'notes.analysis': ({ documentId }) => pipeline.latestAnalysis(documentId),
    'notes.pipelineStatus': ({ documentId }) => pipeline.pipelineStatus(documentId),
    'notes.applyProposedOrder': ({ documentId }) => pipeline.applyProposedOrder(documentId),
    'notes.setPageLock': ({ pageId, locked }) => notes.setPageLock(pageId, locked),
    'notes.gaps': ({ documentId }) => pipeline.gaps(documentId),
    'notes.updateGap': ({ gapId, status }) => pipeline.updateGap(gapId, status),
    'notes.suggestGap': ({ gapId }) => pipeline.suggestGap(gapId),
    'notes.insertGapSuggestion': ({ gapId }) => pipeline.insertGapSuggestion(gapId),
    'notes.convert': ({ documentId }) => pipeline.convert(documentId),
    'notes.contentChecks': ({ documentId }) => notes.contentChecks(documentId),
    'notes.previewPdf': ({ documentId }) => notes.previewPdf(documentId),
    'notes.generateDocument': ({ documentId, format }) => notes.generateDocument(documentId, format),
    'notes.versions': ({ documentId }) => notes.versions(documentId),
    'notes.readVersionFile': ({ versionId }) => notes.readVersionFile(versionId),
    'notes.openVersion': async ({ versionId }) => openPath((await notes.versionFile(versionId)).absolutePath),
    'notes.exportVersion': async ({ versionId, chooseLocation }, event) => {
      if (!chooseLocation) return exportVersion(versionId)
      const file = await notes.versionFile(versionId)
      const format = file.version.format
      const name = `${file.documentTitle} v${file.version.versionNumber}`
      const window = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: format === 'pdf' ? 'Save a copy of the PDF' : 'Save a copy of the Word document',
        defaultPath: join(app.getPath('documents'), `${safeFileName(name, 'document')}.${format}`),
        filters: [format === 'pdf' ? { name: 'PDF document', extensions: ['pdf'] } : { name: 'Word document', extensions: ['docx'] }]
      }
      const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return null
      return exportVersion(versionId, result.filePath)
    },

    'extraction.list': () => extraction.list(),
    'extraction.get': ({ id }) => extraction.get(id),
    'extraction.create': (input) => extraction.create(input),
    'extraction.update': (input) => extraction.update(input),
    'extraction.delete': ({ id }) => extraction.delete(id),
    'extraction.forms': ({ projectId }) => extraction.forms(projectId),
    'extraction.importForm': (input) => extraction.importForm(input),
    'extraction.deleteForm': ({ formId }) => extraction.deleteForm(formId),
    'extraction.process': ({ projectId, formIds, reprocess }) => extraction.process(projectId, formIds, reprocess),
    'extraction.records': ({ projectId }) => extraction.records(projectId),
    'extraction.addRecord': ({ projectId }) => extraction.addRecord(projectId),
    'extraction.updateRecord': (input) => extraction.updateRecord(input),
    'extraction.deleteRecord': ({ recordId }) => extraction.deleteRecord(recordId),
    'extraction.export': ({ projectId, format }) => extraction.export(projectId, format),

    'prompts.notes': async ({ documentId, stage, pageId, options }) =>
      toPromptView(await pipeline.previewPrompt(documentId, stage, pageId, options), developer.isUnlocked),
    'prompts.extraction': async ({ projectName, customInstructions, fields }) =>
      toPromptView(
        buildExtractionPrompt({ projectName, customInstructions, pageCount: 1, fields: fields.map((field, index) => ({ ...field, id: `preview-${index}` })) }),
        developer.isUnlocked
      ),

    'developer.status': async () => developer.status(),
    'developer.unlock': ({ passphrase }) => developer.unlock(passphrase),
    'developer.lock': async () => developer.lock(),
    'developer.systemPrompts': async () => {
      developer.require()
      return systemPromptCatalog()
    },

    'jobs.list': ({ limit }) => queue.list(limit),
    'jobs.cancel': ({ jobId }) => queue.cancel(jobId),
    'jobs.retry': async ({ jobId }) => void (await queue.retry(jobId)),
    'jobs.clearFinished': () => queue.clearFinished(),
    'jobs.retryFailed': async ({ parentId }) => ({ queued: await queue.retryFailed(parentId) }),

    'ai.getSettings': () => settings.getAISettings(),
    'ai.saveKey': ({ provider, apiKey }) => settings.saveKey(provider, apiKey),
    'ai.removeKey': ({ provider }) => settings.removeKey(provider),
    'ai.setModel': ({ provider, model }) => settings.setModel(provider, model),
    'ai.setActive': ({ provider }) => settings.setActive(provider),
    'ai.test': ({ provider }) => settings.testConnection(provider),
    'ai.models': ({ provider }) => settings.listModels(provider),
    'ai.registry': async ({ provider }) => settings.registry(provider),
    'ai.setFreeMode': ({ enabled }) => settings.setFreeMode(enabled),
    'ai.setAutoSelect': ({ enabled }) => settings.setAutoSelect(enabled),
    'ai.setQuotaFallback': ({ enabled }) => settings.setQuotaFallback(enabled),

    'settings.getGeneral': () => settings.getGeneral(),
    'settings.setGeneral': (input) => settings.setGeneral(input),
    'storage.info': async () => {
      const usage = await ctx.store.usage()
      return { root: ctx.store.root, databasePath: runtime.databasePath, usageBytes: usage.bytes, fileCount: usage.files }
    },
    'storage.open': () => openPath(ctx.store.root),
    'storage.change': async (_input, event) => {
      if (queue.activeCount() > 0) {
        throw new AppError('VALIDATION', 'Wait for the current processing tasks to finish before moving the storage folder.')
      }
      const window = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: 'Choose where Scantra AI stores its data',
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
      }
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return { changed: false }
      const target = join(result.filePaths[0], 'ScantraAI')
      if (target === ctx.store.root) return { changed: false }
      if (existsSync(target) && (await readdir(target)).length > 0) {
        throw new AppError('VALIDATION', 'The selected folder already contains a "ScantraAI" folder with files. Choose another location.')
      }
      try {
        await runtime.database.client.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        await mkdir(target, { recursive: true })
        // The previous folder is copied, never deleted: it stays available as a backup.
        await cp(ctx.store.root, target, { recursive: true })
        await writeLocalConfig({ storageRoot: target })
      } catch (error) {
        throw new AppError('STORAGE', 'The data could not be copied to the new location. Nothing was changed.', String(error))
      }
      setTimeout(() => {
        app.relaunch()
        app.exit(0)
      }, 1200)
      return { changed: true }
    },

    'exports.list': () => exports.list(),
    'exports.open': async ({ id }) => openPath((await exports.get(id)).path),
    'exports.reveal': async ({ id }) => {
      const entry = await exports.get(id)
      if (!entry.exists) throw new AppError('NOT_FOUND', 'This file no longer exists on disk.')
      shell.showItemInFolder(entry.path)
    },
    'exports.delete': ({ id }) => exports.delete(id),
    'exports.again': async ({ id }) => {
      const entry = await exports.get(id)
      if (entry.module === 'extraction' && (entry.type === 'csv' || entry.type === 'xlsx')) return extraction.export(entry.sourceId, entry.type)
      const format = entry.type === 'docx' ? 'docx' : 'pdf'
      const latest = (await notes.versions(entry.sourceId)).find((version) => version.format === format)
      if (!latest) throw new AppError('NOT_FOUND', `The source document has no ${format === 'pdf' ? 'PDF' : 'Word'} version to export.`)
      return exportVersion(latest.id)
    }
  }
}

/**
 * Registers one ipcMain handler per contract channel. Each call is checked for a trusted sender,
 * validated against the channel's schema, and its errors are converted to user-safe messages.
 */
export function registerIpc(runtime: Runtime): void {
  const handlers = createHandlers(runtime)
  for (const name of Object.keys(ipcContract) as ChannelName[]) {
    ipcMain.handle(IPC_INVOKE_PREFIX + name, async (event, rawInput): Promise<IpcResult<unknown>> => {
      try {
        if (!isTrustedSender(event)) throw new AppError('VALIDATION', 'Request refused.', `Untrusted sender for ${name}`)
        const parsed = ipcContract[name].input.safeParse(rawInput)
        if (!parsed.success) {
          const issue = parsed.error.issues[0]
          throw new AppError('VALIDATION', issue?.message ? `Invalid input: ${issue.message}` : undefined, `${name}: ${parsed.error.message}`)
        }
        const handler = handlers[name] as (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
        return { ok: true, data: await handler(parsed.data, event) }
      } catch (error) {
        const appError = toAppError(error)
        if (!['VALIDATION', 'NOT_FOUND', 'CANCELLED', 'AI_NOT_CONFIGURED'].includes(appError.code)) {
          runtime.ctx.logger.error(`IPC ${name} failed [${appError.code}]`, appError.detail)
        }
        return { ok: false, error: { code: appError.code, message: appError.message } }
      }
    })
  }
}
