import { count, desc, eq, type SQL } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { documentPages, documentVersions, extractionRecords, formDocuments, notesDocuments, projects } from '@infra/database/schema'
import type { DashboardData } from '@shared/types'
import type { AppContext } from './context'
import { SettingsService } from './settings-service'
import { JobQueue } from './job-queue'
import { ExportService } from './export-service'
import { NotesService } from './notes-service'
import { NotesPipeline } from './notes-pipeline'
import { ExtractionService } from './extraction-service'
import { DeveloperAccess } from './developer-access'

export interface Services {
  settings: SettingsService
  queue: JobQueue
  exports: ExportService
  notes: NotesService
  pipeline: NotesPipeline
  extraction: ExtractionService
  developer: DeveloperAccess
  dashboard(): Promise<DashboardData>
}

/** Wires the application services together. The only place where they are constructed. */
export function createServices(
  ctx: AppContext,
  queueOptions?: { concurrency: number; retryDelaysMs: number[] },
  options: { developerSecret?: string } = {}
): Services {
  const developer = new DeveloperAccess(options.developerSecret)
  const settings = new SettingsService(ctx)
  const queue = new JobQueue(ctx, settings, queueOptions)
  const exports = new ExportService(ctx)
  const notes = new NotesService(ctx, settings, queue)
  const pipeline = new NotesPipeline(ctx, notes, settings, queue)
  const extraction = new ExtractionService(ctx, settings, queue, exports)

  const total = async (table: SQLiteTable, where?: SQL): Promise<number> => {
    const query = ctx.db.select({ value: count() }).from(table)
    const [row] = await (where ? query.where(where) : query)
    return row?.value ?? 0
  }

  async function dashboard(): Promise<DashboardData> {
    const documents = await ctx.db.select().from(notesDocuments).orderBy(desc(notesDocuments.updatedAt)).limit(6)
    const extractionProjects = await ctx.db.select().from(projects).orderBy(desc(projects.updatedAt)).limit(6)
    const recent = [
      ...documents.map((row) => ({ id: row.id, module: 'notes' as const, title: row.title, subtitle: 'Notes document', updatedAt: row.updatedAt })),
      ...extractionProjects.map((row) => ({ id: row.id, module: 'extraction' as const, title: row.name, subtitle: 'Data extraction project', updatedAt: row.updatedAt }))
    ]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6)

    let aiConfigured = true
    try {
      await settings.requireActive()
    } catch {
      aiConfigured = false
    }

    return {
      stats: {
        documents: await total(notesDocuments),
        pagesProcessed: await total(documentPages, eq(documentPages.status, 'processed')),
        extractionProjects: await total(projects),
        formsProcessed: await total(formDocuments, eq(formDocuments.status, 'processed')),
        records: await total(extractionRecords),
        pdfVersions: await total(documentVersions)
      },
      recent,
      recentJobs: await queue.list(8),
      activeJobs: queue.activeCount(),
      aiConfigured
    }
  }

  return { settings, queue, exports, notes, pipeline, extraction, developer, dashboard }
}
