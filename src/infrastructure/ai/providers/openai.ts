import { AppError } from '@shared/errors'
import type { AIModelInfo } from '@shared/types'
import type { AIProvider, AIRequest, AIStructuredResult, AITextResult, FetchLike, ProviderConfig } from '../types'
import { parseJsonFromText, requestJson, runConnectionTest } from '../http'

const BASE_URL = 'https://api.openai.com/v1'

interface ChatResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[]
}

/** Model families that cannot read images or are not chat models; hidden from the model picker. */
const EXCLUDED = /embedding|whisper|tts|audio|realtime|dall-e|image|moderation|transcribe|search|instruct|davinci|babbage|codex|sora/i
const INCLUDED = /^(gpt-|o\d|chatgpt-)/i

/** OpenAI adapter, using the Chat Completions REST API with the user's own key. */
export class OpenAIProvider implements AIProvider {
  readonly id = 'openai' as const
  readonly label = 'OpenAI'

  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  validateConfiguration(config: ProviderConfig): string[] {
    const problems: string[] = []
    if (!config.apiKey.trim()) problems.push('Add an OpenAI API key first.')
    else if (/\s/.test(config.apiKey.trim())) problems.push('The OpenAI API key must not contain spaces.')
    return problems
  }

  async getAvailableModels(config: ProviderConfig, signal?: AbortSignal): Promise<AIModelInfo[]> {
    const result = await requestJson<{ data?: { id: string }[] }>(this.fetchImpl, {
      url: `${BASE_URL}/models`,
      method: 'GET',
      headers: this.headers(config),
      signal,
      timeoutMs: 30_000
    })
    return (result.data ?? [])
      .map((model) => model.id)
      .filter((id) => INCLUDED.test(id) && !EXCLUDED.test(id))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((id) => ({ id, label: id }))
  }

  testConnection(config: ProviderConfig) {
    return runConnectionTest(this, config)
  }

  processImage(request: AIRequest, config: ProviderConfig): Promise<AITextResult> {
    return this.complete(request, config, false)
  }

  processDocument(request: AIRequest, config: ProviderConfig): Promise<AITextResult> {
    return this.complete(request, config, false)
  }

  async generateStructuredOutput(request: AIRequest, config: ProviderConfig): Promise<AIStructuredResult> {
    const result = await this.complete(request, config, true)
    return { json: parseJsonFromText(result.text), raw: result.text, model: result.model }
  }

  private headers(config: ProviderConfig): Record<string, string> {
    return { authorization: `Bearer ${config.apiKey}` }
  }

  private async complete(request: AIRequest, config: ProviderConfig, json: boolean): Promise<AITextResult> {
    if (!config.model) throw new AppError('AI_NOT_CONFIGURED', 'Select an OpenAI model in Settings › AI Configuration.')
    const response = await requestJson<ChatResponse>(this.fetchImpl, {
      url: `${BASE_URL}/chat/completions`,
      headers: this.headers(config),
      signal: request.signal,
      body: {
        model: config.model,
        messages: [
          { role: 'system', content: request.system },
          {
            role: 'user',
            content: [
              { type: 'text', text: request.prompt },
              ...request.images.map((image) => ({
                type: 'image_url',
                image_url: {
                  url: `data:${image.mime};base64,${Buffer.from(image.data).toString('base64')}`,
                  detail: 'high'
                }
              }))
            ]
          }
        ],
        ...(json ? { response_format: { type: 'json_object' } } : {})
      }
    })

    const message = response.choices?.[0]?.message
    if (message?.refusal) throw new AppError('CONTENT_BLOCKED', undefined, message.refusal.slice(0, 300))
    const text = message?.content ?? ''
    if (!text.trim()) {
      const reason = response.choices?.[0]?.finish_reason ?? 'no choice'
      if (reason === 'content_filter') throw new AppError('CONTENT_BLOCKED', undefined, reason)
      throw new AppError('INVALID_AI_OUTPUT', 'The AI returned an empty answer.', `finish_reason=${reason}`)
    }
    return { text, model: config.model }
  }
}
