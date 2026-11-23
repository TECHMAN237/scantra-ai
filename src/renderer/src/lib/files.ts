import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { IncomingFile } from '@shared/types'
import { ACCEPTED_EXTENSIONS, MAX_FILE_BYTES, MAX_PDF_PAGES } from '@shared/constants'

GlobalWorkerOptions.workerSrc = workerUrl

export const ACCEPT_ATTRIBUTE = ACCEPTED_EXTENSIONS.join(',')

export type PreparedFile =
  | { kind: 'image'; name: string; file: IncomingFile }
  | { kind: 'pdf'; name: string; original: IncomingFile; pages: IncomingFile[] }

const extensionOf = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase()

export type OpenedPdf = PDFDocumentProxy & { destroy(): Promise<void> }

/** Loads a PDF from bytes. The caller must call destroy() on the returned document. */
export async function openPdf(data: Uint8Array): Promise<OpenedPdf> {
  // pdf.js takes ownership of the buffer, so hand it a copy.
  const task = getDocument({ data: data.slice() })
  const pdf = await task.promise
  return Object.assign(pdf, { destroy: () => task.destroy() })
}

/** Renders one PDF page to a canvas whose longest side is about `targetSide` pixels. */
export async function renderPdfPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetSide: number,
  canvas: HTMLCanvasElement = document.createElement('canvas')
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: targetSide / Math.max(base.width, base.height) })
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This page could not be rendered.')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, canvasContext: context, viewport }).promise
  page.cleanup()
  return canvas
}

const canvasToJpeg = (canvas: HTMLCanvasElement): Promise<Uint8Array> =>
  new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject) : reject(new Error('Rendering failed.'))),
      'image/jpeg',
      0.9
    )
  )

/**
 * Reads a chosen or dropped file. Images are passed through untouched; PDFs are rendered page by page
 * to images (one page in memory at a time) and the original PDF is kept alongside.
 * Throws an Error with a user-readable message when the file cannot be used.
 */
export async function prepareFile(file: File, onPage?: (done: number, total: number) => void): Promise<PreparedFile> {
  if (!ACCEPTED_EXTENSIONS.includes(extensionOf(file.name))) {
    throw new Error('Unsupported file type. Use JPG, PNG, WEBP or PDF files.')
  }
  if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 50 MB.')
  if (file.size === 0) throw new Error('This file is empty.')
  const data = new Uint8Array(await file.arrayBuffer())
  if (extensionOf(file.name) !== '.pdf') return { kind: 'image', name: file.name, file: { name: file.name, data } }

  let pdf
  try {
    pdf = await openPdf(data)
  } catch {
    throw new Error('This PDF could not be opened. It may be damaged or password-protected.')
  }
  try {
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`This PDF has more than ${MAX_PDF_PAGES} pages.`)
    const pages: IncomingFile[] = []
    const baseName = file.name.replace(/\.pdf$/i, '')
    for (let number = 1; number <= pdf.numPages; number++) {
      const canvas = await renderPdfPage(pdf, number, 2200)
      pages.push({ name: `${baseName} - page ${number}.jpg`, data: await canvasToJpeg(canvas), sourcePageNumber: number })
      canvas.width = canvas.height = 0
      onPage?.(number, pdf.numPages)
    }
    return { kind: 'pdf', name: file.name, original: { name: file.name, data }, pages }
  } finally {
    void pdf.destroy()
  }
}
