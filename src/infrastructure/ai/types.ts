import type { AIModelInfo, ConnectionTestResult, ProviderId } from '@shared/types'

export interface ProviderConfig {
  apiKey: string
  model: string | null
}

export interface AIImage {
  mime: string
  data: Uint8Array
}

export interface AIRequest {
  system: string
  prompt: string
  images: AIImage[]
  signal?: AbortSignal
  /** Called with true when the request waits for the provider's rate limit, and false when it goes out. */
  onWait?: (waiting: boolean) => void
}

export interface AITextResult {
  text: string
  model: string
}

export interface AIStructuredResult {
  json: unknown
  raw: string
  model: string
}

/**
 * Provider-independent contract. The Notes and Data Extraction modules only ever talk to this
 * interface, so providers can be added or swapped without touching them.
 */
export interface AIProvider {
  readonly id: ProviderId
  readonly label: string
  /** Models the given credentials can actually use for image understanding, discovered from the provider. */
  getAvailableModels(config: ProviderConfig, signal?: AbortSignal): Promise<AIModelInfo[]>
  /** Local sanity checks only (no network). Returns a list of problems, empty when the configuration looks usable. */
  validateConfiguration(config: ProviderConfig): string[]
  testConnection(config: ProviderConfig): Promise<ConnectionTestResult>
  /** Sends one image with instructions and returns the model's text answer. */
  processImage(request: AIRequest, config: ProviderConfig): Promise<AITextResult>
  /** Sends several images (the pages of one document) with instructions. */
  processDocument(request: AIRequest, config: ProviderConfig): Promise<AITextResult>
  /** Same as processDocument but requires the answer to be a JSON value. */
  generateStructuredOutput(request: AIRequest, config: ProviderConfig): Promise<AIStructuredResult>
}

export type FetchLike = typeof fetch
