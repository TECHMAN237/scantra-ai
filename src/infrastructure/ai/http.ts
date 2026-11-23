import { AppError, toAppError, type ErrorCode, type RateLimitHints } from '@shared/errors'
import type { ConnectionTestResult } from '@shared/types'
import type { AIProvider, FetchLike, ProviderConfig } from './types'

export const REQUEST_TIMEOUT_MS = 180_000

/** A daily (or monthly) quota is used up: waiting a minute does not help. */
const exhaustedQuota = (text: string) => /per ?day|perday|daily|per ?month|insufficient_quota|credit balance/.test(text)

/**
 * Maps an HTTP failure from a provider to an application error code.
 * A 429 is a temporary rate limit (requests or tokens per minute) unless the provider says a daily quota or the
 * account balance is exhausted. Gemini's per-minute message also mentions "quota" and "billing", so those words
 * alone do not make it permanent.
 */
export function classifyHttpError(status: number, body: string): ErrorCode {
  const text = body.toLowerCase()
  if (status === 401 || status === 403 || /api[_ ]key not valid|invalid api key|incorrect api key|api_key_invalid|permission_denied/.test(text)) {
    return 'INVALID_API_KEY'
  }
  if (status === 429) return exhaustedQuota(text) ? 'QUOTA' : 'RATE_LIMIT'
  if (status === 404 || /model.*(not found|does not exist|is not supported)/.test(text)) return 'MODEL_NOT_FOUND'
  if (status === 408 || status === 504) return 'TIMEOUT'
  if (status >= 500) return 'PROVIDER_UNAVAILABLE'
  if (/safety|blocked|content_policy/.test(text)) return 'CONTENT_BLOCKED'
  return 'UNKNOWN'
}

/** "13h20m59.9s", "44.8s", "2m" → seconds (0 when unreadable). */
function duration(text: string | undefined): number {
  if (!text) return 0
  const part = (unit: string) => Number(new RegExp(`([\\d.]+)${unit}`).exec(text)?.[1] ?? 0)
  return part('h') * 3600 + part('m(?!s)') * 60 + part('s')
}

/** Reads the wait time and per-minute limit a provider reports in a 429/503 answer. */
export function rateLimitHints(body: string, retryAfterHeader: string | null): RateLimitHints | undefined {
  const hints: RateLimitHints = {}
  const seconds =
    duration(/(?:retry|try again) in ((?:[\d.]+h)?(?:[\d.]+m(?!s))?(?:[\d.]+s)?)/i.exec(body)?.[1]) ||
    Number(/"retryDelay"\s*:\s*"([\d.]+)s"/i.exec(body)?.[1]) ||
    Number(retryAfterHeader)
  if (seconds > 0) hints.retryAfterMs = Math.ceil(seconds * 1000)
  if (/per ?minute|perminute/i.test(body)) {
    const limit = Number(/limit:\s*(\d+)/i.exec(body)?.[1])
    if (limit > 0) hints.requestsPerMinute = limit
  }
  return hints.retryAfterMs || hints.requestsPerMinute ? hints : undefined
}

/** Removes anything that looks like a credential before a message reaches logs. */
export function redact(text: string): string {
  return text
    .replace(/(key=)[^&\s"']+/gi, '$1[redacted]')
    .replace(/\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1…[redacted]')
    .replace(/\b(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, '$1…[redacted]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[redacted]')
}

export interface JsonRequest {
  url: string
  method?: 'GET' | 'POST'
  headers: Record<string, string>
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

/** Performs a JSON HTTP request with timeout, cancellation and error classification. */
export async function requestJson<T>(fetchImpl: FetchLike, request: JsonRequest): Promise<T> {
  const timeout = AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS)
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetchImpl(request.url, {
      method: request.method ?? 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal
    })
  } catch (error) {
    if (request.signal?.aborted) throw new AppError('CANCELLED')
    if (timeout.aborted) throw new AppError('TIMEOUT')
    throw new AppError('NETWORK', undefined, redact(String(error)))
  }
  const text = await response.text()
  if (!response.ok) {
    throw new AppError(
      classifyHttpError(response.status, text),
      undefined,
      redact(`HTTP ${response.status}: ${text.slice(0, 600)}`),
      rateLimitHints(text, response.headers?.get?.('retry-after') ?? null)
    )
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new AppError('INVALID_AI_OUTPUT', undefined, 'Provider response was not JSON.')
  }
}

/** Extracts a JSON value from model text, tolerating code fences and surrounding prose. */
export function parseJsonFromText(text: string): unknown {
  const trimmed = text.trim()
  const candidates = [trimmed]
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced) candidates.push(fenced[1].trim())
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // try the next candidate
    }
  }
  throw new AppError('INVALID_AI_OUTPUT', 'The AI answer was not valid JSON.')
}

/** Shared implementation of testConnection: list the models and confirm the selected one is among them. */
export async function runConnectionTest(provider: AIProvider, config: ProviderConfig): Promise<ConnectionTestResult> {
  const problems = provider.validateConfiguration(config)
  if (problems.length) return { ok: false, message: problems[0], models: [] }
  try {
    const models = await provider.getAvailableModels(config)
    if (models.length === 0) {
      return { ok: false, message: 'The key is valid but no compatible model is available for this account.', models }
    }
    if (config.model && !models.some((model) => model.id === config.model)) {
      return {
        ok: true,
        message: `Connected, but the selected model "${config.model}" was not found in your account's model list. Choose another model.`,
        models
      }
    }
    return { ok: true, message: `Connected to ${provider.label}. ${models.length} compatible models available.`, models }
  } catch (error) {
    return { ok: false, message: toAppError(error).message, models: [] }
  }
}
