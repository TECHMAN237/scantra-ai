import type { AppEvent } from '@shared/types'
import type { Db } from '@infra/database/client'
import type { FileStore } from '@infra/storage/file-store'
import type { ProviderRegistry } from '@infra/ai/registry'

/** Encrypts secrets with the operating system's credential protection. Implemented by the Electron layer. */
export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plain: string): string
  decrypt(encrypted: string): string
}

export interface Logger {
  info(message: string): void
  error(message: string, detail?: string): void
}

export interface PdfPrintOptions {
  pageSize: 'A4' | 'Letter'
  landscape: boolean
  marginMm: number
  displayHeaderFooter: boolean
  headerTemplate: string
  footerTemplate: string
}

/** Turns self-contained HTML into PDF bytes. Implemented with Chromium in the Electron layer, stubbed in tests. */
export type PdfRenderer = (html: string, options: PdfPrintOptions) => Promise<Buffer>

/** Everything the application services need. Contains no Electron types so services run under plain Node in tests. */
export interface AppContext {
  db: Db
  store: FileStore
  providers: ProviderRegistry
  cipher: SecretCipher
  logger: Logger
  emit(event: AppEvent): void
  renderPdf: PdfRenderer
  /** Folder holding katex.min.css and its fonts. */
  katexDistDir: string
}

export const newId = (): string => crypto.randomUUID()
export const now = (): number => Date.now()

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })
