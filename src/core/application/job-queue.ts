import { and, desc, eq, inArray } from 'drizzle-orm'
import { processingJobs } from '@infra/database/schema'
import type { ProviderConfig } from '@infra/ai/types'
import type { JobKind, JobStage, JobStatus, ModuleId, ProcessingJob, ProviderId } from '@shared/types'
import { AppError, toAppError } from '@shared/errors'
import { newId, now, sleep, type AppContext } from './context'
import type { AIOperation, SettingsService } from './settings-service'

export interface ActiveAI {
  provider: ProviderId
  config: ProviderConfig & { model: string }
}

export type TargetState = 'queued' | 'processing' | 'failed' | 'cancelled'

export interface JobContext {
  signal: AbortSignal
  /** Reports the pipeline step the job is in; shown to the user as step-based progress. */
  stage(stage: JobStage): Promise<void>
  /** Shows that the job waits for the provider's rate limit (true) or is moving again (false). Pass it as `onWait`. */
  waiting(active: boolean): void
  /**
   * Reports measured progress (0 to 1) and, optionally, the stage it belongs to. Progress never goes down, and 1 is
   * reserved for the queue, which sets it only when the job has completed.
   */
  progress(value: number, stage?: JobStage): Promise<void>
}

/** Implemented by each module: performs the work for one job and mirrors job state onto its target. */
export interface JobRunner {
  /** Which AI capability the job needs; decides the auto-selected free model. */
  operationFor(kind: JobKind): AIOperation
  run(job: ProcessingJob, ai: ActiveAI, context: JobContext): Promise<void>
  markTarget(kind: JobKind, targetId: string, state: TargetState, error?: string): Promise<void>
  /**
   * Called once a job is recorded as completed, before the queue looks for idle state. Lets a module chain
   * follow-up work (for example, render the final PDF after the last page) without polling.
   */
  onCompleted?(job: ProcessingJob): Promise<void>
}

export interface EnqueueInput {
  module: ModuleId
  kind: JobKind
  targetId: string
  parentId: string
  label: string
}

/**
 * Retry policy. A rate limit is not a failure: the provider says when to come back and the rate gate waits for
 * it, so those retries have their own, much larger budget. Transient provider errors (high demand, timeouts,
 * network) back off with the configured delays; a malformed answer is retried once. Only what waiting cannot
 * fix (daily quota, invalid key, blocked content…) fails right away.
 */
const TRANSIENT = new Set(['PROVIDER_UNAVAILABLE', 'TIMEOUT', 'NETWORK'])
const MAX_RATE_LIMIT_RETRIES = 40
const MAX_INVALID_OUTPUT_RETRIES = 1
const MAX_MODEL_SWITCHES = 12
export const DEFAULT_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 60_000, 90_000, 120_000]
const toJob = (row: typeof processingJobs.$inferSelect): ProcessingJob => ({
  ...row,
  module: row.module as ModuleId,
  kind: row.kind as JobKind,
  status: row.status as JobStatus,
  stage: row.stage as JobStage
})

/** Persistent processing queue with bounded concurrency, cancellation and retry. */
export class JobQueue {
  private readonly runners = new Map<ModuleId, JobRunner>()
  private readonly pending: string[] = []
  private readonly running = new Map<string, AbortController>()
  private idleWaiters: (() => void)[] = []

  constructor(
    private readonly ctx: AppContext,
    private readonly settings: SettingsService,
    private readonly options: { concurrency: number; retryDelaysMs: number[] } = { concurrency: 2, retryDelaysMs: DEFAULT_RETRY_DELAYS_MS }
  ) {}

  register(module: ModuleId, runner: JobRunner): void {
    this.runners.set(module, runner)
  }

  /** Jobs left unfinished by a previous session are marked failed so the user can retry them. */
  async recoverInterrupted(): Promise<void> {
    const stale = await this.ctx.db
      .select()
      .from(processingJobs)
      .where(inArray(processingJobs.status, ['queued', 'processing']))
    for (const row of stale) {
      const message = 'Processing was interrupted when Scantra AI closed. Retry to resume.'
      await this.update(row.id, { status: 'failed', stage: 'failed', errorCode: 'CANCELLED', errorMessage: message, endedAt: now() })
      await this.runners.get(row.module as ModuleId)?.markTarget(row.kind as JobKind, row.targetId, 'failed', message)
    }
  }

  async list(limit = 200): Promise<ProcessingJob[]> {
    const rows = await this.ctx.db.select().from(processingJobs).orderBy(desc(processingJobs.createdAt)).limit(limit)
    return rows.map(toJob)
  }

  async get(jobId: string): Promise<ProcessingJob> {
    const [row] = await this.ctx.db.select().from(processingJobs).where(eq(processingJobs.id, jobId))
    if (!row) throw new AppError('NOT_FOUND')
    return toJob(row)
  }

  async enqueue(input: EnqueueInput): Promise<ProcessingJob> {
    const runner = this.runners.get(input.module)
    if (!runner) throw new AppError('UNKNOWN', undefined, `No runner for module ${input.module}`)
    const row = { id: newId(), ...input, status: 'queued' as const, stage: 'queued' as const, progress: 0, createdAt: now() }
    await this.ctx.db.insert(processingJobs).values(row)
    await runner.markTarget(input.kind, input.targetId, 'queued')
    const job = await this.get(row.id)
    this.ctx.emit({ type: 'job', job })
    this.pending.push(job.id)
    this.pump()
    return job
  }

  async cancel(jobId: string): Promise<void> {
    const job = await this.get(jobId)
    if (job.status === 'queued') {
      const index = this.pending.indexOf(jobId)
      if (index !== -1) this.pending.splice(index, 1)
      await this.finish(job, 'cancelled', new AppError('CANCELLED'))
    } else if (job.status === 'processing') {
      this.running.get(jobId)?.abort()
    }
  }

  /** Queues a fresh attempt for the same target; the failed attempt stays in the history. */
  async retry(jobId: string): Promise<ProcessingJob> {
    const job = await this.get(jobId)
    if (job.status !== 'failed' && job.status !== 'cancelled') {
      throw new AppError('VALIDATION', 'Only failed or cancelled tasks can be retried.')
    }
    return this.enqueue({ module: job.module, kind: job.kind, targetId: job.targetId, parentId: job.parentId, label: job.label })
  }

  /**
   * Retries every target of a document or project whose latest attempt failed or was cancelled. Targets that
   * succeeded afterwards or are already running again are left alone. Returns the number of tasks queued.
   */
  async retryFailed(parentId: string): Promise<number> {
    const rows = await this.ctx.db.select().from(processingJobs).where(eq(processingJobs.parentId, parentId)).orderBy(desc(processingJobs.createdAt))
    const latest = new Map<string, typeof processingJobs.$inferSelect>()
    for (const row of rows) {
      const key = `${row.kind}:${row.targetId}`
      if (!latest.has(key)) latest.set(key, row)
    }
    let queued = 0
    for (const row of latest.values()) {
      if (row.status !== 'failed' && row.status !== 'cancelled') continue
      await this.retry(row.id)
      queued++
    }
    return queued
  }

  async clearFinished(): Promise<void> {
    await this.ctx.db.delete(processingJobs).where(inArray(processingJobs.status, ['completed', 'failed', 'cancelled']))
  }

  /** True when the target already has a queued or running job (of the given kind, when specified). */
  async hasActiveJob(targetId: string, kind?: JobKind): Promise<boolean> {
    const rows = await this.ctx.db
      .select()
      .from(processingJobs)
      .where(kind ? and(eq(processingJobs.targetId, targetId), eq(processingJobs.kind, kind)) : eq(processingJobs.targetId, targetId))
    return rows.some((row) => row.status === 'queued' || row.status === 'processing')
  }

  /** The most recent job of one kind for a parent, whatever its status. */
  async latestJob(parentId: string, kind: JobKind): Promise<ProcessingJob | null> {
    const [row] = await this.ctx.db
      .select()
      .from(processingJobs)
      .where(and(eq(processingJobs.parentId, parentId), eq(processingJobs.kind, kind)))
      .orderBy(desc(processingJobs.createdAt))
      .limit(1)
    return row ? toJob(row) : null
  }

  /** Queued or running jobs of one parent (document or project). */
  async activeJobsFor(parentId: string): Promise<ProcessingJob[]> {
    const rows = await this.ctx.db.select().from(processingJobs).where(eq(processingJobs.parentId, parentId))
    return rows.filter((row) => row.status === 'queued' || row.status === 'processing').map(toJob)
  }

  activeCount(): number {
    return this.pending.length + this.running.size
  }

  /** Resolves when no job is queued or running. */
  whenIdle(): Promise<void> {
    if (this.activeCount() === 0) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  private async update(jobId: string, values: Partial<typeof processingJobs.$inferInsert>): Promise<ProcessingJob> {
    await this.ctx.db.update(processingJobs).set(values).where(eq(processingJobs.id, jobId))
    const job = await this.get(jobId)
    this.ctx.emit({ type: 'job', job })
    return job
  }

  private pump(): void {
    while (this.running.size < this.options.concurrency && this.pending.length > 0) {
      const jobId = this.pending.shift() as string
      const controller = new AbortController()
      this.running.set(jobId, controller)
      void this.execute(jobId, controller).finally(() => {
        this.running.delete(jobId)
        this.pump()
        if (this.activeCount() === 0) {
          const waiters = this.idleWaiters
          this.idleWaiters = []
          waiters.forEach((resolve) => resolve())
        }
      })
    }
  }

  private async execute(jobId: string, controller: AbortController): Promise<void> {
    let job: ProcessingJob
    try {
      job = await this.get(jobId)
    } catch {
      return
    }
    const runner = this.runners.get(job.module) as JobRunner
    const STAGE_PROGRESS: Partial<Record<JobStage, number>> = {
      preparing: 0.1,
      analyzing_page: 0.3,
      reconstructing_order: 0.5,
      detecting_gaps: 0.7,
      extracting: 0.5,
      structuring: 0.75,
      validating: 0.9,
      rendering: 0.6,
      reading: 0.1,
      verifying: 0.55
    }
    let currentStage: JobStage = 'preparing'
    let currentProgress = 0
    // Monotonic: a retried step or a later stage with a lower default never moves the bar backwards.
    const advance = (value: number) => (currentProgress = Math.max(currentProgress, Math.min(0.99, value)))
    const context: JobContext = {
      signal: controller.signal,
      stage: async (stage) => {
        if (controller.signal.aborted) return
        currentStage = stage
        await this.update(jobId, { stage, progress: advance(STAGE_PROGRESS[stage] ?? 0.5) })
      },
      progress: async (value, stage) => {
        if (controller.signal.aborted) return
        if (stage) currentStage = stage
        await this.update(jobId, { stage: currentStage, progress: advance(value) })
      },
      waiting: (active) => {
        if (controller.signal.aborted) return
        // The progress is kept: waiting is a pause, not a step back.
        void this.update(jobId, { stage: active ? 'waiting_quota' : currentStage }).catch(() => undefined)
      }
    }
    try {
      let ai = await this.settings.requireActive(runner.operationFor(job.kind))
      job = await this.update(jobId, {
        status: 'processing',
        stage: 'preparing',
        startedAt: now(),
        progress: advance(0.01),
        provider: ai.provider,
        model: ai.config.model
      })
      await runner.markTarget(job.kind, job.targetId, 'processing')

      const attempts = { rateLimit: 0, transient: 0, invalidOutput: 0, modelSwitches: 0 }
      let progressAtLastFailure = currentProgress
      for (;;) {
        try {
          await runner.run(job, ai, context)
          break
        } catch (error) {
          const appError = toAppError(error)
          if (controller.signal.aborted) throw error
          // A long job (a whole document) that moved forward since its last failure gets a fresh retry budget:
          // the budget is meant for one stuck step, not for the whole document.
          if (currentProgress > progressAtLastFailure) {
            attempts.rateLimit = attempts.transient = attempts.invalidOutput = 0
            progressAtLastFailure = currentProgress
          }
          // Daily quota used up, or a model this key cannot use: the settings now resolve another verified free
          // model (when allowed); continue the same task with it. The model used is recorded on the task.
          if ((appError.code === 'QUOTA' || appError.code === 'MODEL_NOT_FOUND') && attempts.modelSwitches++ < MAX_MODEL_SWITCHES) {
            let next: ActiveAI | null = null
            try {
              next = await this.settings.requireActive(runner.operationFor(job.kind))
            } catch (resolveError) {
              // No model left: its message says when the quotas come back, which is the useful one to show.
              if (toAppError(resolveError).code === 'QUOTA') throw resolveError
            }
            if (next && next.config.model !== ai.config.model) {
              this.ctx.logger.info(`Job ${job.id}: ${ai.config.model} unavailable (${appError.code}), continuing with ${next.config.model}`)
              ai = next
              job = await this.update(jobId, { provider: ai.provider, model: ai.config.model })
              continue
            }
          }
          let delay: number | undefined
          if (appError.code === 'RATE_LIMIT') {
            // The rate gate already holds the next request until the provider's window reopens.
            delay = attempts.rateLimit++ < MAX_RATE_LIMIT_RETRIES ? Math.min(this.options.retryDelaysMs[0] ?? 0, 1_000) : undefined
          } else if (TRANSIENT.has(appError.code)) {
            delay = this.options.retryDelaysMs[attempts.transient++]
            if (delay !== undefined && appError.hints?.retryAfterMs) delay = Math.max(delay, appError.hints.retryAfterMs)
          } else if (appError.code === 'INVALID_AI_OUTPUT') {
            delay = attempts.invalidOutput++ < MAX_INVALID_OUTPUT_RETRIES ? (this.options.retryDelaysMs[0] ?? 0) : undefined
          }
          if (delay === undefined) throw error
          context.waiting(true)
          await sleep(delay, controller.signal)
          if (controller.signal.aborted) throw new AppError('CANCELLED')
          context.waiting(false)
        }
      }
      job = await this.update(jobId, { status: 'completed', stage: 'completed', progress: 1, endedAt: now(), errorCode: null, errorMessage: null })
    } catch (error) {
      const appError = controller.signal.aborted ? new AppError('CANCELLED') : toAppError(error)
      await this.finish(job, appError.code === 'CANCELLED' ? 'cancelled' : 'failed', appError)
      return
    }
    try {
      await runner.onCompleted?.(job)
    } catch (error) {
      this.ctx.logger.error(`Follow-up of job ${job.id} failed`, String(error))
    }
  }

  private async finish(job: ProcessingJob, status: 'failed' | 'cancelled', error: AppError): Promise<void> {
    if (status === 'failed') this.ctx.logger.error(`Job ${job.id} failed [${error.code}]`, error.detail)
    try {
      await this.update(job.id, { status, stage: 'failed', endedAt: now(), errorCode: error.code, errorMessage: error.message })
      await this.runners.get(job.module)?.markTarget(job.kind, job.targetId, status, error.message)
    } catch (inner) {
      this.ctx.logger.error(`Could not record the outcome of job ${job.id}`, String(inner))
    }
  }
}
