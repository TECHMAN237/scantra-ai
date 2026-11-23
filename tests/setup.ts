import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'

/** Removes temporary application folders left by previous test runs. */
export default async function setup(): Promise<void> {
  await rm(resolve(import.meta.dirname, '.tmp'), { recursive: true, force: true }).catch(() => undefined)
}
