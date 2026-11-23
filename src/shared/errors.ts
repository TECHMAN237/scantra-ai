/** Centralised error model. Every failure shown to the user goes through an AppError code. */

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'UNSUPPORTED_FILE'
  | 'FILE_TOO_LARGE'
  | 'CORRUPTED_FILE'
  | 'PDF_PARSE'
  | 'STORAGE'
  | 'DATABASE'
  | 'AI_NOT_CONFIGURED'
  | 'INVALID_API_KEY'
  | 'RATE_LIMIT'
  | 'QUOTA'
  | 'MODEL_NOT_FOUND'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'CONTENT_BLOCKED'
  | 'INVALID_AI_OUTPUT'
  | 'PDF_GENERATION'
  | 'EXPORT'
  | 'CANCELLED'
  | 'UNKNOWN'

const USER_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION: 'Some of the information provided is not valid.',
  NOT_FOUND: 'The requested item could not be found. It may have been deleted.',
  UNSUPPORTED_FILE: 'This file type is not supported. Use JPG, PNG, WEBP or PDF files.',
  FILE_TOO_LARGE: 'This file is too large. The maximum size is 50 MB per file.',
  CORRUPTED_FILE: 'This file could not be read. It may be corrupted or incomplete.',
  PDF_PARSE: 'This PDF could not be opened. It may be damaged or password-protected.',
  STORAGE: 'A file could not be saved or read. Check that the storage folder is accessible and has free space.',
  DATABASE: 'The local database reported a problem. Restart Scantra AI and try again.',
  AI_NOT_CONFIGURED:
    'No AI provider is configured yet. Open Settings › AI Configuration, add an API key and select a model.',
  INVALID_API_KEY:
    'The AI provider rejected your API key. Check the key in Settings › AI Configuration and test the connection.',
  RATE_LIMIT: 'The AI provider is receiving too many requests. Wait a moment, then retry.',
  QUOTA:
    'The daily quota of this model is used up for your API key. Processing can resume when the quota resets (usually the next day), or with another model selected in Settings › AI Configuration.',
  MODEL_NOT_FOUND:
    'The selected AI model is not available for your account. Choose another model in Settings › AI Configuration.',
  NETWORK: 'The AI provider could not be reached. Check your internet connection and retry.',
  TIMEOUT: 'The AI provider took too long to answer. Retry, or try a faster model.',
  PROVIDER_UNAVAILABLE: 'The AI provider is temporarily unavailable. Retry in a few minutes.',
  CONTENT_BLOCKED: 'The AI provider declined to process this page. Review the page content or try another model.',
  INVALID_AI_OUTPUT:
    'The AI returned a response that could not be used. Retry, or try another model if the problem persists.',
  PDF_GENERATION: 'The PDF could not be generated. Review the document content and try again.',
  EXPORT: 'The export could not be created. Check that the destination is writable.',
  CANCELLED: 'The operation was cancelled.',
  UNKNOWN: 'Something went wrong. Try again; if the problem persists, check the application logs.'
}

/** What a provider said about its limits when it refused a request. */
export interface RateLimitHints {
  /** How long the provider asked to wait before the next request. */
  retryAfterMs?: number
  /** Requests-per-minute limit the provider reported for this model. */
  requestsPerMinute?: number
}

export class AppError extends Error {
  readonly code: ErrorCode
  /** Technical detail for logs. Never shown as-is to the user. */
  readonly detail?: string
  readonly hints?: RateLimitHints

  constructor(code: ErrorCode, message?: string, detail?: string, hints?: RateLimitHints) {
    super(message ?? USER_MESSAGES[code])
    this.name = 'AppError'
    this.code = code
    this.detail = detail
    this.hints = hints
  }
}

export function userMessage(code: ErrorCode): string {
  return USER_MESSAGES[code]
}

/** Converts anything thrown into an AppError with a user-safe message. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  if (error instanceof Error && error.name === 'AbortError') return new AppError('CANCELLED', undefined, detail)
  if (/SQLITE|libsql/i.test(detail)) return new AppError('DATABASE', undefined, detail)
  if (/ENOSPC|EACCES|EPERM|ENOENT|EBUSY/.test(detail)) return new AppError('STORAGE', undefined, detail)
  return new AppError('UNKNOWN', undefined, detail)
}

export interface SerializedError {
  code: ErrorCode
  message: string
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: SerializedError }
