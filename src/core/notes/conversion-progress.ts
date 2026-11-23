import type { DocumentPage, PipelineStatus } from '@shared/types'

/**
 * Overall progress of a one-shot conversion, as one percentage the user can follow. The bar is split by work:
 * reading the PDF and importing its pages, transcribing every page with the AI (most of the time), then rendering
 * the final PDF. Every part is measured from real state — page statuses and the stage of running jobs.
 */

/** Share of the bar used by reading the PDF and importing its pages (done in the renderer before conversion starts). */
export const IMPORT_SHARE = 0.15
/** Share of the bar used by rendering the final PDF. */
export const RENDER_SHARE = 0.05
const TRANSCRIBE_SHARE = 1 - IMPORT_SHARE - RENDER_SHARE

export type ConversionPhase = 'transcribing' | 'generating' | 'done' | 'failed' | 'interrupted'

export interface ConversionProgress {
  /** Between 0 and 1. */
  value: number
  phase: ConversionPhase
  /** Pages transcribed so far. */
  transcribed: number
  total: number
  /** Pages whose transcription failed. */
  failed: number
}

/** Progress of the import step, as a share of the whole bar: `fraction` is the share of the import already done. */
export const importProgress = (fraction: number): number => IMPORT_SHARE * Math.max(0, Math.min(1, fraction))

export function conversionProgress(
  pages: Pick<DocumentPage, 'id' | 'status'>[],
  status: Pick<PipelineStatus, 'activeJobs' | 'conversion'>,
  hasPdfVersion: boolean
): ConversionProgress {
  const total = pages.length
  const transcribed = pages.filter((page) => page.status === 'processed').length
  const failed = pages.filter((page) => page.status === 'failed').length
  const running = new Map(status.activeJobs.filter((job) => job.kind === 'extract-page').map((job) => [job.targetId, job.progress]))
  const pageShare = (page: Pick<DocumentPage, 'id' | 'status'>) => (page.status === 'processed' ? 1 : Math.max(0, Math.min(0.95, running.get(page.id) ?? 0)))
  const transcription = total ? pages.reduce((sum, page) => sum + pageShare(page), 0) / total : 0
  const transcribing = IMPORT_SHARE + TRANSCRIBE_SHARE * transcription

  const phase: ConversionPhase = status.conversion?.state ?? (total > 0 && transcribed === total && hasPdfVersion ? 'done' : 'interrupted')
  if (phase === 'done') return { value: 1, phase, transcribed, total, failed }
  if (phase === 'generating') {
    const render = status.activeJobs.find((job) => job.kind === 'generate-document')?.progress ?? 0
    return { value: 1 - RENDER_SHARE + RENDER_SHARE * Math.min(0.95, render), phase, transcribed, total, failed }
  }
  return { value: transcribing, phase, transcribed, total, failed }
}
