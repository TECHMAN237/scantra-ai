import { app, BrowserWindow } from 'electron'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AppError } from '@shared/errors'
import type { PdfRenderer } from '@core/application/context'

/**
 * Prints self-contained HTML to PDF with Chromium (Electron's printToPDF). One hidden window at a time;
 * the HTML is written to a temporary file so very large documents are not limited by data-URL size.
 */
export function createPdfRenderer(tempDir: string): PdfRenderer {
  let chain: Promise<unknown> = Promise.resolve()

  const render: PdfRenderer = (html, options) => {
    const run = async (): Promise<Buffer> => {
      await mkdir(tempDir, { recursive: true })
      const file = join(tempDir, `print-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`)
      await writeFile(file, html, 'utf8')
      const window = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, offscreen: true }
      })
      try {
        await window.loadURL(pathToFileURL(file).href)
        // Give the compositor a moment so embedded fonts are decoded before pagination.
        await new Promise((resolve) => setTimeout(resolve, 150))
        const marginInches = options.marginMm / 25.4
        const pdf = await window.webContents.printToPDF({
          pageSize: options.pageSize,
          landscape: options.landscape,
          printBackground: true,
          preferCSSPageSize: false,
          displayHeaderFooter: options.displayHeaderFooter,
          headerTemplate: options.headerTemplate,
          footerTemplate: options.footerTemplate,
          margins: {
            top: marginInches + (options.displayHeaderFooter ? 0.12 : 0),
            bottom: marginInches + (options.displayHeaderFooter ? 0.12 : 0),
            left: marginInches,
            right: marginInches
          },
          generateDocumentOutline: true
        })
        return Buffer.from(pdf)
      } catch (error) {
        throw new AppError('PDF_GENERATION', undefined, String(error))
      } finally {
        if (!window.isDestroyed()) window.destroy()
        await rm(file, { force: true }).catch(() => undefined)
      }
    }
    const result = chain.then(run, run)
    chain = result.catch(() => undefined)
    return result
  }
  return render
}

export const katexDistDir = (): string =>
  app.isPackaged ? join(process.resourcesPath, 'katex') : join(app.getAppPath(), 'node_modules', 'katex', 'dist')
