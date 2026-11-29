import type { ConversionStatus, JobStage } from '@shared/types'
import { TRANSFORM_STAGES } from '@shared/constants'

/**
 * What the transformation screen shows: ONE percentage and ONE message for the whole document. Both come from the
 * backend job (its stage and its measured progress); the screen never invents progress. The import of the file
 * (reading the PDF into page images, before the job exists) fills the start of the preparation range.
 */

/** Share of the bar used by the import, before the backend job starts: the first part of "preparation". */
export const IMPORT_SHARE = TRANSFORM_STAGES.preparing.to * 0.8

export const importProgress = (fraction: number): number => IMPORT_SHARE * Math.max(0, Math.min(1, fraction))

export type TransformPhase = 'running' | 'done' | 'failed' | 'interrupted' | 'none'

/** Messages per backend stage. Reading and reconstruction happen in the same request, so they share messages. */
const STAGE_MESSAGES: Partial<Record<JobStage, string[]>> = {
  queued: ['Preparing your document…'],
  preparing: ['Preparing your document…'],
  reading: ['Analyzing handwritten content…', 'Understanding academic concepts…', 'Reconstructing lecture notes…', 'Verifying mathematical expressions…'],
  verifying: ['Reviewing examples and exercises…', 'Correcting identified errors…'],
  structuring: ['Organizing chapters and sections…'],
  rendering: ['Generating your final PDF…'],
  validating: ['Finalizing your document…'],
  waiting_quota: ['Waiting for the AI quota — the transformation resumes automatically…']
}

export interface TransformDisplay {
  phase: TransformPhase
  /** 0 to 1. */
  value: number
  message: string
}

/** `tick` rotates between the messages of the current stage (they all describe work that stage really does). */
export function transformDisplay(conversion: ConversionStatus | null, tick = 0): TransformDisplay {
  if (!conversion) return { phase: 'none', value: 0, message: '' }
  if (conversion.state === 'done') return { phase: 'done', value: 1, message: 'Your document is ready!' }
  const messages = STAGE_MESSAGES[conversion.stage] ?? ['Transforming your document…']
  const value = Math.min(0.99, Math.max(0, conversion.progress))
  if (conversion.state === 'failed') return { phase: 'failed', value, message: conversion.error ?? 'The transformation stopped.' }
  if (conversion.state === 'interrupted') return { phase: 'interrupted', value, message: 'The transformation was interrupted when Scantra AI closed.' }
  return { phase: 'running', value, message: messages[tick % messages.length] }
}
