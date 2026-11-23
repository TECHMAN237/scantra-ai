import { app, safeStorage } from 'electron'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, type Database } from '@infra/database/client'
import { FileStore } from '@infra/storage/file-store'
import { ProviderRegistry } from '@infra/ai/registry'
import { redact } from '@infra/ai/http'
import { createServices, type Services } from '@core/application/services'
import type { AppContext, Logger, SecretCipher } from '@core/application/context'
import type { AppEvent } from '@shared/types'
import { createPdfRenderer, katexDistDir } from './pdf-printer'

const CONFIG_FILE = 'config.json'

interface LocalConfig {
  storageRoot?: string
}

const configPath = () => join(app.getPath('userData'), CONFIG_FILE)

export function readLocalConfig(): LocalConfig {
  try {
    return JSON.parse(readFileSync(configPath(), 'utf8')) as LocalConfig
  } catch {
    return {}
  }
}

export async function writeLocalConfig(config: LocalConfig): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(configPath(), JSON.stringify(config, null, 2))
}

/** Where documents, the database and exports are stored. Configurable from Settings › Storage. */
export function resolveStorageRoot(): string {
  const configured = readLocalConfig().storageRoot
  if (configured && existsSync(configured)) return configured
  return join(app.getPath('userData'), 'ScantraAI')
}

/** API keys are encrypted with Windows DPAPI through Electron's safeStorage. */
const cipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
}

function createLogger(root: string): Logger {
  const file = join(root, 'logs', 'scantra.log')
  const write = (level: string, message: string, detail?: string) => {
    const line = `${new Date().toISOString()} [${level}] ${redact(message)}${detail ? ` | ${redact(detail)}` : ''}\n`
    if (!app.isPackaged) process.stdout.write(line)
    void appendFile(file, line).catch(() => undefined)
  }
  return {
    info: (message) => write('info', message),
    error: (message, detail) => write('error', message, detail)
  }
}

export interface Runtime {
  ctx: AppContext
  services: Services
  database: Database
  databasePath: string
}

/** Opens storage and the database, then builds the application services. */
export async function bootstrap(emit: (event: AppEvent) => void): Promise<Runtime> {
  const root = resolveStorageRoot()
  const store = new FileStore(root)
  await store.ensureLayout()
  const logger = createLogger(root)
  const databasePath = join(root, 'database', 'scantra.db')
  const database = await openDatabase(databasePath, join(app.getAppPath(), 'drizzle'))
  const ctx: AppContext = {
    db: database.db,
    store,
    providers: ProviderRegistry.default(),
    cipher,
    logger,
    emit,
    renderPdf: createPdfRenderer(join(root, 'temp')),
    katexDistDir: katexDistDir()
  }
  // Hash of the developer passphrase, embedded at build time from .env (see scripts/dev-access.mjs). Absent: no developer access.
  const services = createServices(ctx, undefined, { developerSecret: import.meta.env.MAIN_VITE_DEV_ACCESS })
  await services.queue.recoverInterrupted()
  logger.info(`Scantra AI ${app.getVersion()} started. Storage: ${root}`)
  return { ctx, services, database, databasePath }
}
