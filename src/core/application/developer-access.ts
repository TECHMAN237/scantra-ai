import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { DeveloperStatus } from '@shared/types'
import { AppError } from '@shared/errors'
import { sleep } from './context'

/**
 * Developer access gates what ordinary users of the app never see: the internal system prompts.
 *
 * Only builds made with a passphrase hash (`MAIN_VITE_DEV_ACCESS`, written to `.env` by
 * `npm run dev-access`) offer it at all, and it is unlocked per session with that passphrase. The passphrase
 * itself is never stored: only a salted scrypt hash is embedded in the main-process bundle.
 *
 * Format of the secret: `scrypt$<N>$<salt base64>$<hash base64>`. Keep it in sync with scripts/dev-access.mjs.
 */

const KEY_LENGTH = 32
const COST = 16384

export function hashPassphrase(passphrase: string, salt: Buffer = randomBytes(16)): string {
  const hash = scryptSync(passphrase.normalize('NFKC'), salt, KEY_LENGTH, { N: COST, r: 8, p: 1 })
  return `scrypt$${COST}$${salt.toString('base64')}$${hash.toString('base64')}`
}

function parseSecret(secret: string | undefined): { cost: number; salt: Buffer; hash: Buffer } | null {
  const parts = secret?.trim().split('$')
  if (!parts || parts.length !== 4 || parts[0] !== 'scrypt') return null
  const cost = Number(parts[1])
  const salt = Buffer.from(parts[2], 'base64')
  const hash = Buffer.from(parts[3], 'base64')
  if (!Number.isInteger(cost) || cost < 1024 || (cost & (cost - 1)) !== 0 || salt.length < 8 || hash.length !== KEY_LENGTH) return null
  return { cost, salt, hash }
}

export class DeveloperAccess {
  private readonly secret: ReturnType<typeof parseSecret>
  private unlocked = false
  private failures = 0

  constructor(secret: string | undefined) {
    this.secret = parseSecret(secret)
  }

  status(): DeveloperStatus {
    return { available: this.secret !== null, unlocked: this.unlocked }
  }

  get isUnlocked(): boolean {
    return this.unlocked
  }

  /** Unlocks for the rest of the session. Each failed attempt waits longer before answering. */
  async unlock(passphrase: string): Promise<DeveloperStatus> {
    if (!this.secret) throw new AppError('VALIDATION', 'Developer access is not enabled in this build.')
    const candidate = scryptSync(passphrase.normalize('NFKC'), this.secret.salt, KEY_LENGTH, { N: this.secret.cost, r: 8, p: 1 })
    if (!timingSafeEqual(candidate, this.secret.hash)) {
      this.failures++
      await sleep(Math.min(10_000, 500 * 2 ** Math.min(this.failures, 5)))
      throw new AppError('VALIDATION', 'Incorrect passphrase.')
    }
    this.failures = 0
    this.unlocked = true
    return this.status()
  }

  lock(): DeveloperStatus {
    this.unlocked = false
    return this.status()
  }

  /** Throws unless unlocked. */
  require(): void {
    if (!this.unlocked) throw new AppError('VALIDATION', 'Developer access is locked.')
  }
}
