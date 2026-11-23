import { createClient, type Client } from '@libsql/client'
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import * as schema from './schema'

export type Db = LibSQLDatabase<typeof schema>

export interface Database {
  db: Db
  client: Client
  close(): Promise<void>
}

/**
 * Opens (creating if needed) the SQLite database file and applies pending migrations.
 * Pass ':memory:' for tests.
 */
export async function openDatabase(filePath: string, migrationsFolder: string): Promise<Database> {
  const url = filePath === ':memory:' ? ':memory:' : pathToFileURL(filePath).href
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const client = createClient({ url })
  await client.execute('PRAGMA foreign_keys = ON')
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder })
  return {
    db,
    client,
    async close() {
      client.close()
    }
  }
}
