import { mkdir, writeFile, readFile, rm, rename, stat, readdir, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { AppError } from '@shared/errors'

/** Characters Windows forbids in file names, plus control characters. */
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Produces a filesystem-safe file name while keeping it recognisable. */
export function safeFileName(name: string, fallback = 'file'): string {
  const extension = extname(name).replace(UNSAFE, '').slice(0, 10)
  let base = name.slice(0, name.length - extname(name).length)
  base = base.replace(UNSAFE, '_').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80)
  if (!base || RESERVED.test(base)) base = fallback
  return base + extension.toLowerCase()
}

/**
 * All application files live under one root directory. Every path handed to this class is
 * relative to that root and is checked so it can never escape it.
 */
export class FileStore {
  readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  static readonly layout = ['database', 'documents/notes', 'documents/extraction', 'exports', 'temp', 'logs']

  async ensureLayout(): Promise<void> {
    for (const dir of FileStore.layout) await mkdir(join(this.root, dir), { recursive: true })
  }

  /** Resolves a root-relative path and rejects anything that would leave the root. */
  resolve(relativePath: string): string {
    if (isAbsolute(relativePath) || relativePath.includes('\0')) {
      throw new AppError('STORAGE', undefined, `Rejected path: ${relativePath}`)
    }
    const full = resolve(this.root, normalize(relativePath))
    const rel = relative(this.root, full)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
      throw new AppError('STORAGE', undefined, `Path escapes storage root: ${relativePath}`)
    }
    return full
  }

  toRelative(absolutePath: string): string {
    return relative(this.root, absolutePath).split(sep).join('/')
  }

  /** Writes a new file. Refuses to overwrite: original files are never replaced. */
  async writeNew(relativePath: string, data: Uint8Array | string): Promise<void> {
    const full = this.resolve(relativePath)
    await mkdir(dirname(full), { recursive: true })
    try {
      await writeFile(full, data, { flag: 'wx' })
    } catch (error) {
      throw new AppError('STORAGE', undefined, String(error))
    }
  }

  async read(relativePath: string): Promise<Buffer> {
    try {
      return await readFile(this.resolve(relativePath))
    } catch (error) {
      throw new AppError('STORAGE', 'A stored file is missing or unreadable.', String(error))
    }
  }

  exists(relativePath: string): boolean {
    return existsSync(this.resolve(relativePath))
  }

  async size(relativePath: string): Promise<number> {
    return (await stat(this.resolve(relativePath))).size
  }

  async move(from: string, to: string): Promise<void> {
    const target = this.resolve(to)
    await mkdir(dirname(target), { recursive: true })
    await rename(this.resolve(from), target)
  }

  async copyOut(relativePath: string, absoluteDestination: string): Promise<void> {
    await mkdir(dirname(absoluteDestination), { recursive: true })
    await copyFile(this.resolve(relativePath), absoluteDestination)
  }

  /** Removes a file or directory inside the root. Missing targets are ignored. */
  async remove(relativePath: string): Promise<void> {
    await rm(this.resolve(relativePath), { recursive: true, force: true })
  }

  async usage(): Promise<{ bytes: number; files: number }> {
    let bytes = 0
    let files = 0
    const walk = async (dir: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) await walk(full)
        else if (entry.isFile()) {
          bytes += (await stat(full)).size
          files++
        }
      }
    }
    await walk(this.root)
    return { bytes, files }
  }
}

export const notesDir = (documentId: string) => `documents/notes/${documentId}`
export const extractionDir = (projectId: string) => `documents/extraction/${projectId}`
