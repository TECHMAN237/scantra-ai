import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { AppError } from '@shared/errors'
import { MAX_FILE_BYTES } from '@shared/constants'

export type DetectedType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'

/** Identifies a file from its first bytes. The file name and extension are never trusted. */
export function detectFileType(data: Uint8Array): DetectedType | null {
  if (data.length < 12) return null
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  const ascii = (start: number, end: number) => String.fromCharCode(...data.subarray(start, end))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(0, 5) === '%PDF-') return 'application/pdf'
  return null
}

export const extensionFor: Record<DetectedType, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf'
}

export interface InspectedImage {
  mime: Exclude<DetectedType, 'application/pdf'>
  width: number
  height: number
  size: number
  sha256: string
  phash: string
  thumbnail: Buffer
}

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Checks size and type. Throws an AppError the user can understand. */
export function validateIncoming(data: Uint8Array): DetectedType {
  if (data.length === 0) throw new AppError('CORRUPTED_FILE', 'This file is empty.')
  if (data.length > MAX_FILE_BYTES) throw new AppError('FILE_TOO_LARGE')
  const type = detectFileType(data)
  if (!type) throw new AppError('UNSUPPORTED_FILE')
  return type
}

/**
 * Difference hash: 64 bits describing the brightness gradients of the picture.
 * Two photos of the same page produce hashes that differ by only a few bits.
 */
async function differenceHash(data: Uint8Array): Promise<string> {
  const pixels = await sharp(data).rotate().greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()
  let hex = ''
  for (let row = 0; row < 8; row++) {
    let byte = 0
    for (let col = 0; col < 8; col++) {
      byte = (byte << 1) | (pixels[row * 9 + col] > pixels[row * 9 + col + 1] ? 1 : 0)
    }
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

/** Decodes an image fully (detecting corruption), and produces its metadata, fingerprints and thumbnail. */
export async function inspectImage(data: Uint8Array): Promise<InspectedImage> {
  const mime = validateIncoming(data)
  if (mime === 'application/pdf') throw new AppError('UNSUPPORTED_FILE', 'Expected an image but received a PDF.')
  try {
    const metadata = await sharp(data).metadata()
    if (!metadata.width || !metadata.height) throw new Error('missing dimensions')
    // EXIF orientations 5-8 swap width and height once the image is displayed upright.
    const swapped = (metadata.orientation ?? 1) >= 5
    const thumbnail = await sharp(data)
      .rotate()
      .resize(360, 480, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer()
    return {
      mime,
      width: swapped ? metadata.height : metadata.width,
      height: swapped ? metadata.width : metadata.height,
      size: data.length,
      sha256: sha256(data),
      phash: await differenceHash(data),
      thumbnail
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('CORRUPTED_FILE', undefined, String(error))
  }
}

/**
 * Prepares a stored page for the AI: applies the EXIF orientation and the user's rotation,
 * limits the longest side and re-encodes as JPEG. The stored original is never modified.
 */
export async function prepareForAI(data: Uint8Array, rotation: number, maxSide = 2400): Promise<Buffer> {
  try {
    let pipeline = sharp(data).rotate()
    if (rotation % 360 !== 0) pipeline = sharp(await pipeline.toBuffer()).rotate(rotation)
    return await pipeline
      .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 88 })
      .toBuffer()
  } catch (error) {
    throw new AppError('CORRUPTED_FILE', undefined, String(error))
  }
}
