import sharp from 'sharp'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { openDatabase, type Database } from '@infra/database/client'
import { FileStore } from '@infra/storage/file-store'
import { ProviderRegistry } from '@infra/ai/registry'
import type { AIProvider, AIRequest, ProviderConfig } from '@infra/ai/types'
import { runConnectionTest } from '@infra/ai/http'
import { createServices, type Services } from '@core/application/services'
import type { AppContext } from '@core/application/context'
import type { AppEvent } from '@shared/types'

export const MIGRATIONS = resolve(import.meta.dirname, '../drizzle')
const TMP_ROOT = resolve(import.meta.dirname, '.tmp')

/** Scriptable stand-in for a real provider. No network access, no API key needed. */
export class MockProvider implements AIProvider {
  readonly id = 'gemini' as const
  readonly label = 'Mock provider'
  requests: AIRequest[] = []
  /** Model id used by each request, in order; proves no silent model switching. */
  modelsUsed: string[] = []
  models = [{ id: 'mock-vision-1', label: 'Mock Vision 1' }]
  textResponder: (request: AIRequest) => string | Promise<string> = () => '# Title\n\nTranscribed paragraph.'
  jsonResponder: (request: AIRequest) => unknown | Promise<unknown> = () => ({ values: {} })

  async getAvailableModels() {
    return this.models
  }
  validateConfiguration(config: ProviderConfig) {
    return config.apiKey.trim() ? [] : ['Add an API key first.']
  }
  testConnection(config: ProviderConfig) {
    return runConnectionTest(this, config)
  }
  async processImage(request: AIRequest, config: ProviderConfig) {
    this.requests.push(request)
    this.modelsUsed.push(config.model ?? '')
    return { text: await this.textResponder(request), model: config.model ?? '' }
  }
  processDocument(request: AIRequest, config: ProviderConfig) {
    return this.processImage(request, config)
  }
  async generateStructuredOutput(request: AIRequest, config: ProviderConfig) {
    this.requests.push(request)
    this.modelsUsed.push(config.model ?? '')
    const json = await this.jsonResponder(request)
    return { json, raw: JSON.stringify(json), model: config.model ?? '' }
  }
}

export interface TestApp {
  ctx: AppContext
  services: Services
  provider: MockProvider
  events: AppEvent[]
  root: string
  database: Database
  /** Stores a key and model so processing can run. */
  configureAI(): Promise<void>
  dispose(): Promise<void>
}

export async function createTestApp(options: { cipherAvailable?: boolean; concurrency?: number } = {}): Promise<TestApp> {
  mkdirSync(TMP_ROOT, { recursive: true })
  const root = mkdtempSync(join(TMP_ROOT, 'app-'))
  const store = new FileStore(root)
  await store.ensureLayout()
  const database = await openDatabase(join(root, 'database', 'scantra.db'), MIGRATIONS)
  const provider = new MockProvider()
  const events: AppEvent[] = []
  const ctx: AppContext = {
    db: database.db,
    store,
    providers: new ProviderRegistry([provider]),
    cipher: {
      isAvailable: () => options.cipherAvailable ?? true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`).toString('base64'),
      decrypt: (encrypted) => Buffer.from(encrypted, 'base64').toString().replace(/^enc:/, '')
    },
    logger: { info: () => undefined, error: () => undefined },
    emit: (event) => events.push(event),
    // Tests run without Chromium: the "PDF" is the HTML wrapped in a minimal PDF-like envelope so assertions can
    // inspect what would be printed. Real printing is covered by the end-to-end test.
    renderPdf: async (html) => Buffer.from(`%PDF-1.7\n%scantra-test\n1 0 obj << /Type /Page >> endobj\n${html}\n%%EOF`),
    katexDistDir: resolve(import.meta.dirname, '../node_modules/katex/dist')
  }
  const services = createServices(ctx, { concurrency: options.concurrency ?? 2, retryDelaysMs: [5, 5] })
  return {
    ctx,
    services,
    provider,
    events,
    root,
    database,
    async configureAI() {
      await services.settings.saveKey('gemini', 'test-key-1234567890')
      // The mock provider is not on the verified free registry, so tests run with Free Mode off.
      await services.settings.setFreeMode(false)
      await services.settings.setAutoSelect(false)
      await services.settings.setModel('gemini', 'mock-vision-1')
    },
    async dispose() {
      await services.queue.whenIdle()
      await database.close()
      // On Windows the SQLite file can stay locked briefly after closing; leftovers are purged by tests/setup.ts.
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/** Renders a synthetic "page" with visible text so each seed gives a visually distinct image. */
export async function makeImage(seed: string, format: 'jpeg' | 'png' | 'webp' = 'jpeg', width = 600, height = 800): Promise<Uint8Array> {
  const lines = Array.from({ length: 12 }, (_, index) => {
    const y = 80 + index * 55
    const length = 120 + ((seed.charCodeAt(index % seed.length) * (index + 3)) % 380)
    return `<rect x="50" y="${y}" width="${length}" height="14" fill="#222"/>`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${lines}</svg>`
  const image = sharp(Buffer.from(svg))
  const buffer = format === 'png' ? await image.png().toBuffer() : format === 'webp' ? await image.webp().toBuffer() : await image.jpeg({ quality: 90 }).toBuffer()
  return new Uint8Array(buffer)
}

/** Reads one entry of a zip archive (used to inspect generated .docx files) without extra dependencies. */
export function readZipEntry(archive: Buffer, name: string): string {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end === -1) throw new Error('Not a zip archive')
  const count = archive.readUInt16LE(end + 10)
  let offset = archive.readUInt32LE(end + 16)
  for (let index = 0; index < count; index++) {
    if (archive.readUInt32LE(offset) !== 0x02014b50) throw new Error('Corrupt central directory')
    const method = archive.readUInt16LE(offset + 10)
    const compressedSize = archive.readUInt32LE(offset + 20)
    const nameLength = archive.readUInt16LE(offset + 28)
    const extraLength = archive.readUInt16LE(offset + 30)
    const commentLength = archive.readUInt16LE(offset + 32)
    const localOffset = archive.readUInt32LE(offset + 42)
    const entryName = archive.subarray(offset + 46, offset + 46 + nameLength).toString()
    if (entryName === name) {
      const localNameLength = archive.readUInt16LE(localOffset + 26)
      const localExtraLength = archive.readUInt16LE(localOffset + 28)
      const start = localOffset + 30 + localNameLength + localExtraLength
      const data = archive.subarray(start, start + compressedSize)
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8')
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  throw new Error(`Entry ${name} not found`)
}

