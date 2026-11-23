import { describe, expect, it } from 'vitest'
import { createClient } from '@libsql/client'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase } from '@infra/database/client'
import { MIGRATIONS } from '../helpers'

/** A database created by the first release (migration 0000 only) must upgrade in place without losing rows. */
describe('database upgrade from the previous version', () => {
  it('applies the document-intelligence migration and keeps existing documents, pages and settings', async () => {
    const tmp = resolve(import.meta.dirname, '../.tmp')
    mkdirSync(tmp, { recursive: true })
    const file = join(mkdtempSync(join(tmp, 'upgrade-')), 'scantra.db')
    const legacy = createClient({ url: pathToFileURL(file).href })
    for (const statement of readFileSync(join(MIGRATIONS, '0000_nappy_jigsaw.sql'), 'utf8').split('--> statement-breakpoint')) {
      if (statement.trim()) await legacy.execute(statement)
    }
    // Record the first migration the way drizzle's migrator does, so only the second one is pending.
    await legacy.execute('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)')
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { when: number }[] }
    await legacy.execute({ sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)', args: ['legacy', journal.entries[0].when] })
    await legacy.execute("INSERT INTO notes_documents (id, title, description, language, options_json, pdf_settings_json, created_at, updated_at) VALUES ('d1', 'Old doc', '', 'fr', '{\"structure\":true,\"correctLanguage\":true,\"organize\":false,\"customInstructions\":\"keep\"}', '{\"font\":\"Arial\"}', 1, 1)")
    await legacy.execute("INSERT INTO document_pages (id, document_id, position, original_file_name, stored_path, thumb_path, mime, size, width, height, rotation, sha256, phash, status, content, created_at, updated_at) VALUES ('p1', 'd1', 0, 'a.jpg', 'x', 'y', 'image/jpeg', 1, 1, 1, 0, 'h', 'ph', 'processed', 'Old text', 1, 1)")
    await legacy.execute("INSERT INTO processing_jobs (id, module, target_id, parent_id, label, status, progress, created_at) VALUES ('j1', 'notes', 'p1', 'd1', 'x', 'completed', 1, 1)")
    legacy.close()

    const upgraded = await openDatabase(file, MIGRATIONS)
    try {
      const tables = (await upgraded.client.execute("SELECT name FROM sqlite_master WHERE type = 'table'")).rows.map((row) => String(row.name))
      expect(tables).toEqual(expect.arrayContaining(['document_analyses', 'document_gaps']))
      const page = (await upgraded.client.execute('SELECT content, position_locked, analysis_json FROM document_pages')).rows[0]
      expect(page).toMatchObject({ content: 'Old text', position_locked: 0, analysis_json: null })
      const job = (await upgraded.client.execute('SELECT kind, stage FROM processing_jobs')).rows[0]
      expect(job).toMatchObject({ kind: 'extract-page', stage: 'queued' })
      const document = (await upgraded.client.execute('SELECT title, options_json FROM notes_documents')).rows[0]
      expect(document.title).toBe('Old doc')
      const { readOptions } = await import('@core/application/notes-service')
      expect(readOptions(String(document.options_json))).toEqual({ mode: 'structure', documentKind: 'general', customInstructions: 'keep', marginNotes: true, redrawDiagrams: true })
    } finally {
      await upgraded.close()
    }
  })
})
