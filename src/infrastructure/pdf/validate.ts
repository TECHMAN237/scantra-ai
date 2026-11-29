import { AppError } from '@shared/errors'

/**
 * Structural checks on a generated PDF before it is stored as a version: it must exist, not be empty, be a complete
 * PDF file (header and end-of-file marker) and contain at least one page. A PDF failing them is never presented as a
 * result.
 */
export function validatePdf(file: Uint8Array): { pages: number } {
  if (!file || file.length === 0) throw new AppError('PDF_GENERATION', 'The generated PDF is empty. Try generating it again.', 'empty pdf')
  const buffer = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new AppError('PDF_GENERATION', 'The generated file is not a valid PDF.', 'missing %PDF- header')
  if (!buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1').includes('%%EOF')) {
    throw new AppError('PDF_GENERATION', 'The generated PDF is incomplete. Try generating it again.', 'missing %%EOF trailer')
  }
  const pages = (buffer.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
  if (pages === 0) throw new AppError('PDF_GENERATION', 'The generated PDF has no pages.', 'no /Type /Page object')
  return { pages }
}

/** Checks on the HTML printed to PDF: every section anchor and formula made it into the page. */
export function inspectRenderedHtml(html: string): { sections: number; mathErrors: number } {
  return {
    sections: (html.match(/<h[1-3] id="sec-\d+"/g) ?? []).length,
    mathErrors: (html.match(/class="math-error"/g) ?? []).length
  }
}
