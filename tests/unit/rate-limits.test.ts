import { describe, expect, it } from 'vitest'
import { rateLimitHints } from '@infra/ai/http'
import { RateGate } from '@infra/ai/rate-gate'

const GEMINI_PER_MINUTE =
  '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-4-hydrogen, description: Generate content requests per minute limit exceeded on Free Tier.\\nPlease retry in 44.808733679s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"44s"}]}}'

describe('provider rate-limit answers', () => {
  it('reads the wait time and the per-minute limit from a Gemini 429', () => {
    expect(rateLimitHints(GEMINI_PER_MINUTE, null)).toEqual({ retryAfterMs: 44_809, requestsPerMinute: 5 })
    expect(rateLimitHints('{"error":"busy"}', '12')).toEqual({ retryAfterMs: 12_000 })
    expect(rateLimitHints('{"error":"busy"}', null)).toBeUndefined()
    // The daily-quota answer gives the wait in hours and minutes, and no per-minute limit.
    expect(rateLimitHints('limit: 20, description: requests per day limit exceeded. Please retry in 13h20m59.965s.', null)).toEqual({ retryAfterMs: 48_059_965 })
  })
})

describe('rate gate', () => {
  const fast = () => new RateGate({ windowMs: 300, defaultCooldownMs: 50, now: () => Date.now() })

  it('lets requests through until a limit is learned, then paces them in a sliding window', async () => {
    const gate = fast()
    const start = Date.now()
    for (let index = 0; index < 4; index++) await gate.acquire('m')
    expect(Date.now() - start).toBeLessThan(100)

    gate.penalize('m', { requestsPerMinute: 2 })
    expect(gate.limitOf('m')).toBe(2)
    const waits: boolean[] = []
    const paced = Date.now()
    await gate.acquire('m', undefined, (waiting) => waits.push(waiting))
    await gate.acquire('m')
    await gate.acquire('m')
    // Two requests per 300 ms window, after the default cooldown: the third waits for the window to reopen.
    expect(Date.now() - paced).toBeGreaterThanOrEqual(250)
    expect(waits).toEqual([true, false])
  })

  it('honours the wait the provider asked for, per model only, and stops waiting when cancelled', async () => {
    const gate = fast()
    gate.penalize('slow', { retryAfterMs: 200, requestsPerMinute: 10 })
    const other = Date.now()
    await gate.acquire('other')
    expect(Date.now() - other).toBeLessThan(50)
    const start = Date.now()
    await gate.acquire('slow')
    expect(Date.now() - start).toBeGreaterThanOrEqual(600)

    gate.penalize('slow', { retryAfterMs: 5_000 })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 30)
    await expect(gate.acquire('slow', controller.signal)).rejects.toMatchObject({ code: 'CANCELLED' })
  })
})
