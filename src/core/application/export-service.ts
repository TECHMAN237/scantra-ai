import { desc, eq } from 'drizzle-orm'
import { existsSync } from 'node:fs'
import { rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { exportsTable } from '@infra/database/schema'
import { safeFileName } from '@infra/storage/file-store'
import type { ExportEntry, ExportType, ModuleId } from '@shared/types'
import { AppError } from '@shared/errors'
import { newId, now, type AppContext } from './context'

export interface NewExport {
  name: string
  type: ExportType
  module: ModuleId
  sourceId: string
  sourceLabel: string
  data: Uint8Array | string
  /** Absolute destination chosen by the user; defaults to the application's exports folder. */
  destination?: string
}

const toEntry = (row: typeof exportsTable.$inferSelect): ExportEntry => ({
  ...row,
  type: row.type as ExportType,
  module: row.module as ModuleId,
  exists: existsSync(row.path)
})

/** Registry of the files exported by the user. Exports are real files on disk. */
export class ExportService {
  constructor(private readonly ctx: AppContext) {}

  async list(): Promise<ExportEntry[]> {
    const rows = await this.ctx.db.select().from(exportsTable).orderBy(desc(exportsTable.createdAt))
    return rows.map(toEntry)
  }

  async get(id: string): Promise<ExportEntry> {
    const [row] = await this.ctx.db.select().from(exportsTable).where(eq(exportsTable.id, id))
    if (!row) throw new AppError('NOT_FOUND')
    return toEntry(row)
  }

  /** A path in the exports folder that does not collide with an existing file. */
  private freePath(name: string, type: ExportType): string {
    const directory = join(this.ctx.store.root, 'exports')
    const base = safeFileName(name, 'export').replace(/\.[a-z0-9]+$/i, '')
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/(\d{8})(\d{4})/, '$1-$2')
    let candidate = join(directory, `${base}-${stamp}.${type}`)
    for (let index = 2; existsSync(candidate); index++) candidate = join(directory, `${base}-${stamp}-${index}.${type}`)
    return candidate
  }

  async create(input: NewExport): Promise<ExportEntry> {
    const path = input.destination ?? this.freePath(input.name, input.type)
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, input.data)
    } catch (error) {
      throw new AppError('EXPORT', undefined, String(error))
    }
    const id = newId()
    await this.ctx.db.insert(exportsTable).values({
      id,
      name: input.name,
      type: input.type,
      module: input.module,
      sourceId: input.sourceId,
      sourceLabel: input.sourceLabel,
      path,
      size: (await stat(path)).size,
      createdAt: now()
    })
    this.ctx.emit({ type: 'invalidate', scope: 'exports' })
    return this.get(id)
  }

  /** Deletes the export record and its file. Only files recorded as exports can be removed this way. */
  async delete(id: string): Promise<void> {
    const entry = await this.get(id)
    await rm(entry.path, { force: true })
    await this.ctx.db.delete(exportsTable).where(eq(exportsTable.id, id))
    this.ctx.emit({ type: 'invalidate', scope: 'exports' })
  }
}
