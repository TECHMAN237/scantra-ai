import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GeminiProvider } from '@infra/ai/providers/gemini'
import { OpenAIProvider } from '@infra/ai/providers/openai'
import { classifyHttpError, parseJsonFromText, redact } from '@infra/ai/http'
import { detectFileType, inspectImage, prepareForAI, validateIncoming } from '@infra/storage/image'
import { FileStore, safeFileName } from '@infra/storage/file-store'
import { headerFooterTemplates, loadKatexAssets, renderDocumentHtml } from '@infra/pdf/html-renderer'
import { parseDocument } from '@core/document/ir'
import { buildXlsx } from '@infra/export/xlsx'
import { DEFAULT_PDF_SETTINGS } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { SchemaField } from '@shared/types'
import sharp from 'sharp'
import { makeImage } from '../helpers'

type Call = { url: string; init: RequestInit }

function mockFetch(responder: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = []
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} }
    calls.push(call)
    const { status = 200, body } = responder(call)
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof fetch
  return { impl, calls }
}

const image = { mime: 'image/jpeg', data: new Uint8Array([1, 2, 3]) }

describe('Gemini adapter', () => {
  it('discovers models that support content generation', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: {
        models: [
          { name: 'models/gemini-a-pro', displayName: 'Gemini A Pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-embedding-1', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/other-model', supportedGenerationMethods: ['generateContent'] }
        ]
      }
    }))
    const models = await new GeminiProvider(impl).getAvailableModels({ apiKey: 'KEY', model: null })
    expect(models).toEqual([{ id: 'gemini-a-pro', label: 'Gemini A Pro' }])
    expect(calls[0].url).not.toContain('KEY')
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY')
  })

  it('sends the image and prompt, and returns the text', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { candidates: [{ content: { parts: [{ text: 'Hello ' }, { text: 'world' }] } }] }
    }))
    const result = await new GeminiProvider(impl).processImage(
      { system: 'SYS', prompt: 'PROMPT', images: [image] },
      { apiKey: 'KEY', model: 'gemini-a-pro' }
    )
    expect(result.text).toBe('Hello world')
    const body = JSON.parse(String(calls[0].init.body))
    expect(body.systemInstruction.parts[0].text).toBe('SYS')
    expect(body.contents[0].parts[0].inlineData.data).toBe(Buffer.from([1, 2, 3]).toString('base64'))
    expect(calls[0].url).toContain('/models/gemini-a-pro:generateContent')
  })

  it('maps provider failures to understandable errors', async () => {
    const cases: [number, string, string][] = [
      [400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}', 'INVALID_API_KEY'],
      // Gemini's per-minute refusal also says "quota" and "billing": it is temporary, so it must be retried.
      [429, '{"error":{"message":"You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 5, description: Generate content requests per minute limit exceeded on Free Tier. Please retry in 44.8s."}}', 'RATE_LIMIT'],
      [429, '{"error":{"message":"Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, description: requests per day limit exceeded on Free Tier."}}', 'QUOTA'],
      [429, '{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","code":"insufficient_quota"}}', 'QUOTA'],
      [429, '{"error":{"message":"Too many requests"}}', 'RATE_LIMIT'],
      [404, '{"error":{"message":"models/x is not found"}}', 'MODEL_NOT_FOUND'],
      [503, 'overloaded', 'PROVIDER_UNAVAILABLE']
    ]
    for (const [status, body, code] of cases) {
      const { impl } = mockFetch(() => ({ status, body }))
      await expect(
        new GeminiProvider(impl).processImage({ system: '', prompt: '', images: [image] }, { apiKey: 'K', model: 'm' })
      ).rejects.toMatchObject({ code })
    }
  })

  it('reports blocked and empty answers', async () => {
    const blocked = mockFetch(() => ({ body: { promptFeedback: { blockReason: 'SAFETY' } } }))
    await expect(
      new GeminiProvider(blocked.impl).processImage({ system: '', prompt: '', images: [] }, { apiKey: 'K', model: 'm' })
    ).rejects.toMatchObject({ code: 'CONTENT_BLOCKED' })
    const empty = mockFetch(() => ({ body: { candidates: [{ finishReason: 'MAX_TOKENS' }] } }))
    await expect(
      new GeminiProvider(empty.impl).processImage({ system: '', prompt: '', images: [] }, { apiKey: 'K', model: 'm' })
    ).rejects.toMatchObject({ code: 'INVALID_AI_OUTPUT' })
  })

  it('reports network failures and cancellation', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(new GeminiProvider(failing).getAvailableModels({ apiKey: 'K', model: null })).rejects.toMatchObject({
      code: 'NETWORK'
    })
    const controller = new AbortController()
    controller.abort()
    const aborting = (async (_url: unknown, init?: RequestInit) => {
      init?.signal?.throwIfAborted()
      return new Response('{}')
    }) as unknown as typeof fetch
    await expect(
      new GeminiProvider(aborting).processImage(
        { system: '', prompt: '', images: [], signal: controller.signal },
        { apiKey: 'K', model: 'm' }
      )
    ).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('tests the connection and validates configuration locally', async () => {
    const provider = new GeminiProvider(mockFetch(() => ({ status: 400, body: 'API key not valid' })).impl)
    expect(provider.validateConfiguration({ apiKey: '', model: null })).toHaveLength(1)
    expect(provider.validateConfiguration({ apiKey: 'has space', model: null })).toHaveLength(1)
    const result = await provider.testConnection({ apiKey: 'bad-key', model: null })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('rejected your API key')
  })
})

describe('OpenAI adapter', () => {
  it('lists chat models only', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { data: [{ id: 'gpt-x' }, { id: 'gpt-x-audio-preview' }, { id: 'text-embedding-3' }, { id: 'o9-mini' }] }
    }))
    const models = await new OpenAIProvider(impl).getAvailableModels({ apiKey: 'sk-secret', model: null })
    expect(models.map((model) => model.id)).toEqual(['o9-mini', 'gpt-x'])
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer sk-secret')
  })

  it('requests JSON for structured output and parses it', async () => {
    const { impl, calls } = mockFetch(() => ({
      body: { choices: [{ message: { content: '{"values":{"age":31}}' } }] }
    }))
    const result = await new OpenAIProvider(impl).generateStructuredOutput(
      { system: 'SYS', prompt: 'PROMPT', images: [image] },
      { apiKey: 'sk-secret', model: 'gpt-x' }
    )
    expect(result.json).toEqual({ values: { age: 31 } })
    const body = JSON.parse(String(calls[0].init.body))
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[1].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('maps an invalid key and a refusal', async () => {
    const invalid = mockFetch(() => ({ status: 401, body: { error: { message: 'Incorrect API key provided' } } }))
    await expect(
      new OpenAIProvider(invalid.impl).processImage({ system: '', prompt: '', images: [] }, { apiKey: 'k', model: 'm' })
    ).rejects.toMatchObject({ code: 'INVALID_API_KEY' })
    const refusal = mockFetch(() => ({ body: { choices: [{ message: { content: null, refusal: 'I cannot help' } }] } }))
    await expect(
      new OpenAIProvider(refusal.impl).processImage({ system: '', prompt: '', images: [] }, { apiKey: 'k', model: 'm' })
    ).rejects.toMatchObject({ code: 'CONTENT_BLOCKED' })
  })
})

describe('AI helpers', () => {
  it('parses JSON wrapped in prose or code fences', () => {
    expect(parseJsonFromText('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonFromText('Here it is: {"a":{"b":2}} done')).toEqual({ a: { b: 2 } })
    expect(() => parseJsonFromText('no json here')).toThrowError(AppError)
  })

  it('never lets credentials reach logs', () => {
    const text = redact('GET /models?key=AIzaSyA1234567890abcdef Bearer sk-proj-abcdefghijklmnop and sk-abcdef1234567890')
    expect(text).not.toContain('AIzaSyA1234567890abcdef')
    expect(text).not.toContain('abcdefghijklmnop')
    expect(text).not.toContain('1234567890')
  })

  it('classifies HTTP statuses', () => {
    expect(classifyHttpError(403, '')).toBe('INVALID_API_KEY')
    expect(classifyHttpError(504, '')).toBe('TIMEOUT')
    expect(classifyHttpError(400, 'blocked by safety')).toBe('CONTENT_BLOCKED')
  })
})

describe('file validation', () => {
  it('detects file types from content, not from names', async () => {
    expect(detectFileType(await makeImage('a', 'jpeg'))).toBe('image/jpeg')
    expect(detectFileType(await makeImage('a', 'png'))).toBe('image/png')
    expect(detectFileType(await makeImage('a', 'webp'))).toBe('image/webp')
    expect(detectFileType(new TextEncoder().encode('%PDF-1.7 rest of file'))).toBe('application/pdf')
    expect(detectFileType(new TextEncoder().encode('MZ this is an executable'))).toBeNull()
  })

  it('rejects empty, unsupported and corrupted files', async () => {
    expect(() => validateIncoming(new Uint8Array())).toThrowError(/empty/)
    expect(() => validateIncoming(new TextEncoder().encode('plain text, not an image'))).toThrowError(/not supported/)
    const truncated = (await makeImage('a', 'png')).slice(0, 60)
    await expect(inspectImage(truncated)).rejects.toMatchObject({ code: 'CORRUPTED_FILE' })
  })

  it('reads dimensions, fingerprints and a thumbnail', async () => {
    const data = await makeImage('page-one', 'jpeg', 600, 800)
    const info = await inspectImage(data)
    expect(info).toMatchObject({ mime: 'image/jpeg', width: 600, height: 800, size: data.length })
    expect(info.sha256).toHaveLength(64)
    expect(info.phash).toHaveLength(16)
    expect(detectFileType(info.thumbnail)).toBe('image/jpeg')
    const other = await inspectImage(await makeImage('completely different', 'jpeg'))
    expect(other.phash).not.toBe(info.phash)
  })

  it('applies the rotation for the AI without touching the original', async () => {
    const data = await makeImage('rot', 'jpeg', 600, 800)
    const copy = new Uint8Array(data)
    const rotated = await sharp(await prepareForAI(data, 90)).metadata()
    expect([rotated.width, rotated.height]).toEqual([800, 600])
    expect(data).toEqual(copy)
  })

  it('creates safe file names', () => {
    expect(safeFileName('../../etc/passwd')).toBe('.._.._etc_passwd'.replace(/^[. ]+/, ''))
    expect(safeFileName('cours: bio<1>?.JPG')).toBe('cours_ bio_1__.jpg')
    expect(safeFileName('CON.png')).toBe('file.png')
    expect(safeFileName('')).toBe('file')
  })

  it('confines every path to the storage root', async () => {
    mkdirSync(resolve(__dirname, '../.tmp'), { recursive: true })
    const store = new FileStore(mkdtempSync(join(resolve(__dirname, '../.tmp'), 'store-')))
    expect(() => store.resolve('../outside.txt')).toThrowError(AppError)
    expect(() => store.resolve('a/../../outside.txt')).toThrowError(AppError)
    expect(() => store.resolve('C:\\Windows\\system32\\x')).toThrowError(AppError)
    await store.writeNew('a/b.txt', 'one')
    await expect(store.writeNew('a/b.txt', 'two')).rejects.toMatchObject({ code: 'STORAGE' })
    expect((await store.read('a/b.txt')).toString()).toBe('one')
  })
})

describe('document HTML rendering (PDF engine)', () => {
  const settings = { ...DEFAULT_PDF_SETTINGS, title: 'Operating Systems', author: 'Zali' }
  const meta = { title: 'Operating Systems', author: 'Zali', date: '18 November 2026' }
  const assets = loadKatexAssets(resolve(__dirname, '../../node_modules/katex/dist'))
  const markdown = [
    '# Operating Systems',
    '## 1. Definition',
    'An **operating system** is *system software* with `code`, accents éàùç and inline math $E = mc^2$.',
    '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$',
    '- Process management\n- Memory management\n  - Paging\n  - Segmentation',
    '1. First\n2. Second',
    ':::definition Semaphore\nA **semaphore** is an integer $s \\ge 0$.\n:::',
    ':::ai-suggestion Possible missing content\nThe missing step.\n:::',
    '| Name | Role |\n| --- | --- |\n| Kernel | Core |\n| Shell | Interface |',
    'Unclear word: [[unclear: sémaphore]] and [[review: diagram of scheduler]].'
  ].join('\n\n')

  it('inlines KaTeX fonts so the page is self-contained', () => {
    expect(assets.css).toContain('data:font/woff2;base64,')
    expect(assets.css).not.toMatch(/url\(fonts\//)
  })

  it('renders every block type with semantic markup and rendered equations', () => {
    const html = renderDocumentHtml(parseDocument(markdown), settings, meta, assets)
    expect(html).toContain('<h1 id="sec-1">Operating Systems</h1>')
    expect(html).toContain('<h2 id="sec-2">1. Definition</h2>')
    expect(html).toContain('class="katex"')
    expect(html).toContain('<div class="equation">')
    expect(html).toContain('<ul><li>Process management</li>')
    expect(html).toContain('<ol><li>First</li>')
    expect(html).toContain('callout callout-definition')
    expect(html).toContain('Definition — Semaphore')
    expect(html).toContain('AI Suggested Reconstruction — NOT PRESENT IN ORIGINAL SOURCE')
    expect(html).toContain('<table><thead><tr><th>Name</th>')
    expect(html).toContain('class="marker unclear"')
    expect(html).toContain('[To review: diagram of scheduler]')
    expect(html).not.toContain('\uFFFD')
  })

  it('applies themes, cover page, equation numbering and header/footer templates', () => {
    const plain = renderDocumentHtml(parseDocument(markdown), settings, meta, assets)
    expect(plain).not.toContain('class="cover"')
    expect(plain).not.toContain('<span class="eq-number">')
    const styled = renderDocumentHtml(parseDocument(markdown), { ...settings, theme: 'study', coverPage: true, numberEquations: true }, meta, assets)
    expect(styled).toContain('class="theme-study"')
    expect(styled).toContain('class="cover"')
    expect(styled).toContain('<span class="eq-number">(1)</span>')
    const templates = headerFooterTemplates({ ...settings, headerText: 'OS notes' }, meta)
    expect(templates.header).toContain('OS notes')
    expect(templates.footer).toContain('class="pageNumber"')
    expect(headerFooterTemplates({ ...settings, pageNumbers: false, showHeader: false }, meta).footer).toBe('<div></div>')
  })

  it('shows unparseable LaTeX as flagged source instead of dropping it', () => {
    const html = renderDocumentHtml(parseDocument('Broken $\\frac{1$ here'), settings, meta, assets)
    expect(html).toContain('class="math-error"')
    expect(html).toContain('\\frac{1')
  })
})

describe('Excel export', () => {
  it('writes a workbook with field labels as headers and typed cells', async () => {
    const fields: SchemaField[] = [
      { id: '1', key: 'name', label: 'Full name', type: 'text', required: true, description: '', options: [] },
      { id: '2', key: 'age', label: 'Age', type: 'number', required: false, description: '', options: [] },
      { id: '3', key: 'langs', label: 'Languages', type: 'multiple_choice', required: false, description: '', options: ['FR', 'EN'] }
    ]
    const buffer = await buildXlsx('Field Survey / Region A', fields, [
      { values: { name: 'Zali', age: 24, langs: ['FR', 'EN'] } },
      { values: { name: 'Ama', age: null, langs: [] } }
    ])
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
    const sheet = workbook.worksheets[0]
    expect(sheet.getRow(1).values).toEqual([undefined, 'Full name', 'Age', 'Languages'])
    expect(sheet.getRow(2).getCell(2).value).toBe(24)
    expect(sheet.getRow(2).getCell(3).value).toBe('FR; EN')
    expect(sheet.rowCount).toBe(3)
  })
})
