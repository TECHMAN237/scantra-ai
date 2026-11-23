import { AppError } from '@shared/errors'
import type { AIModelInfo } from '@shared/types'
import type { AIProvider, AIRequest, AIStructuredResult, AITextResult, FetchLike, ProviderConfig } from '../types'
import { parseJsonFromText, requestJson, runConnectionTest } from '../http'

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'

interface GeminiModel {
  name: string
  displayName?: string
  supportedGenerationMethods?: string[]
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
}

/** Google Gemini adapter, using the Generative Language REST API with the user's own key. */
export class GeminiProvider implements AIProvider {
  readonly id = 'gemini' as const
  readonly label = 'Google Gemini'

  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  validateConfiguration(config: ProviderConfig): string[] {
    const problems: string[] = []
    if (!config.apiKey.trim()) problems.push('Add a Gemini API key first.')
    else if (/\s/.test(config.apiKey.trim())) problems.push('The Gemini API key must not contain spaces.')
    return problems
  }

  async getAvailableModels(config: ProviderConfig, signal?: AbortSignal): Promise<AIModelInfo[]> {
    const models: GeminiModel[] = []
    let pageToken = ''
    for (let page = 0; page < 10; page++) {
      const url = `${BASE_URL}/models?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
      const result = await requestJson<{ models?: GeminiModel[]; nextPageToken?: string }>(this.fetchImpl, {
        url,
        method: 'GET',
        headers: { 'x-goog-api-key': config.apiKey },
        signal,
        timeoutMs: 30_000
      })
      models.push(...(result.models ?? []))
      if (!result.nextPageToken) break
      pageToken = result.nextPageToken
    }
    return models
      .filter((model) => model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => ({ id: model.name.replace(/^models\//, ''), label: model.displayName ?? model.name }))
      .filter((model) => /^gemini/i.test(model.id) && !/embedding|aqa|tts|audio|image-generation|live/i.test(model.id))
      .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))
  }

  testConnection(config: ProviderConfig) {
    return runConnectionTest(this, config)
  }

  processImage(request: AIRequest, config: ProviderConfig): Promise<AITextResult> {
    return this.generate(request, config, false)
  }

  processDocument(request: AIRequest, config: ProviderConfig): Promise<AITextResult> {
    return this.generate(request, config, false)
  }

  async generateStructuredOutput(request: AIRequest, config: ProviderConfig): Promise<AIStructuredResult> {
    const result = await this.generate(request, config, true)
    return { json: parseJsonFromText(result.text), raw: result.text, model: result.model }
  }

  private async generate(request: AIRequest, config: ProviderConfig, json: boolean): Promise<AITextResult> {
    if (!config.model) throw new AppError('AI_NOT_CONFIGURED', 'Select a Gemini model in Settings › AI Configuration.')
    const response = await requestJson<GeminiResponse>(this.fetchImpl, {
      url: `${BASE_URL}/models/${encodeURIComponent(config.model)}:generateContent`,
      headers: { 'x-goog-api-key': config.apiKey },
      signal: request.signal,
      body: {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [
          {
            role: 'user',
            parts: [
              ...request.images.map((image) => ({
                inlineData: { mimeType: image.mime, data: Buffer.from(image.data).toString('base64') }
              })),
              { text: request.prompt }
            ]
          }
        ],
        generationConfig: { temperature: 0.1, ...(json ? { responseMimeType: 'application/json' } : {}) }
      }
    })

    if (response.promptFeedback?.blockReason) {
      throw new AppError('CONTENT_BLOCKED', undefined, `blockReason=${response.promptFeedback.blockReason}`)
    }
    const candidate = response.candidates?.[0]
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === 'string')
      .map((part) => part.text)
      .join('')
    if (!text.trim()) {
      const reason = candidate?.finishReason ?? 'no candidate'
      if (/SAFETY|RECITATION|PROHIBITED|BLOCK/i.test(reason)) throw new AppError('CONTENT_BLOCKED', undefined, reason)
      throw new AppError('INVALID_AI_OUTPUT', 'The AI returned an empty answer.', `finishReason=${reason}`)
    }
    return { text, model: config.model }
  }
}
