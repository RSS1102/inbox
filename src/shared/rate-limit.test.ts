import { RateLimitedError } from 'forges'
import { describe, expect, it } from 'vitest'
import {
  extractRateLimitResetAt,
  formatRateLimitResetLabel,
  formatResetCountdown,
  isRateLimitError,
  parseRateLimitResetHeader,
} from './rate-limit'

describe('rate-limit helpers', () => {
  const BASE_NOW = Date.UTC(2026, 11, 22, 12, 0, 0)

  describe('formatResetCountdown', () => {
    it('formats durations of 1 hour or more compactly', () => {
      expect(formatResetCountdown(BASE_NOW + (1 * 60 + 45) * 60_000, BASE_NOW)).toBe('1h45m')
      expect(formatResetCountdown(BASE_NOW + (1 * 60 + 5) * 60_000, BASE_NOW)).toBe('1h05m')
      expect(formatResetCountdown(BASE_NOW + 2 * 3_600_000, BASE_NOW)).toBe('2h')
      expect(formatResetCountdown(BASE_NOW + 3_600_000, BASE_NOW)).toBe('1h')
      expect(formatResetCountdown(BASE_NOW + 3_599_000, BASE_NOW)).toBe('1h')
    })

    it('formats durations between 1 minute and 1 hour', () => {
      expect(formatResetCountdown(BASE_NOW + 14 * 60_000, BASE_NOW)).toBe('14m')
      expect(formatResetCountdown(BASE_NOW + 5 * 60_000, BASE_NOW)).toBe('5m')
      expect(formatResetCountdown(BASE_NOW + (4 * 60 + 59) * 1000, BASE_NOW)).toBe('4m59s')
      expect(formatResetCountdown(BASE_NOW + (2 * 60 + 5) * 1000, BASE_NOW)).toBe('2m05s')
      expect(formatResetCountdown(BASE_NOW + 60_000, BASE_NOW)).toBe('1m')
    })

    it('formats sub-minute durations in seconds', () => {
      expect(formatResetCountdown(BASE_NOW + 45_000, BASE_NOW)).toBe('45s')
      expect(formatResetCountdown(BASE_NOW + 1000, BASE_NOW)).toBe('1s')
      expect(formatResetCountdown(BASE_NOW + 250, BASE_NOW)).toBe('1s')
    })

    it('never produces negative durations when expired or invalid', () => {
      expect(formatResetCountdown(BASE_NOW, BASE_NOW)).toBe('now')
      expect(formatResetCountdown(BASE_NOW - 30_000, BASE_NOW)).toBe('now')
      expect(formatResetCountdown(Number.NaN, BASE_NOW)).toBe('')
      expect(formatResetCountdown(Number.POSITIVE_INFINITY, BASE_NOW)).toBe('')
    })
  })

  describe('formatRateLimitResetLabel', () => {
    it('formats human-readable reset labels', () => {
      expect(formatRateLimitResetLabel(BASE_NOW + (1 * 60 + 45) * 60_000, BASE_NOW)).toBe('Reset in 1h45m')
      expect(formatRateLimitResetLabel(BASE_NOW + 14 * 60_000, BASE_NOW)).toBe('Reset in 14m')
      expect(formatRateLimitResetLabel(BASE_NOW + 45_000, BASE_NOW)).toBe('Reset in 45s')
      expect(formatRateLimitResetLabel(BASE_NOW - 1000, BASE_NOW)).toBe('Resets shortly')
      expect(formatRateLimitResetLabel(Number.NaN, BASE_NOW)).toBe('')
    })
  })

  describe('isRateLimitError', () => {
    it('identifies forges RateLimitedError, HTTP 429, and rate-limit messages', () => {
      expect(isRateLimitError(new RateLimitedError('Rate limited by the forge', 403, ''))).toBe(true)
      expect(isRateLimitError({ status: 429, message: 'Too many requests' })).toBe(true)
      expect(isRateLimitError(new Error('API rate limit exceeded'))).toBe(true)
      expect(isRateLimitError('Rate limited by the forge')).toBe(true)
      expect(isRateLimitError(new Error('network down'))).toBe(false)
      expect(isRateLimitError(null)).toBe(false)
    })
  })

  describe('parseRateLimitResetHeader', () => {
    it('prefers retry-after seconds or HTTP-date over x-ratelimit-reset', () => {
      const headers = new Headers({
        'retry-after': '120',
        'x-ratelimit-reset': String(Math.floor((BASE_NOW + 3_600_000) / 1000)),
      })
      expect(parseRateLimitResetHeader(headers, BASE_NOW)).toBe(BASE_NOW + 120_000)

      const httpDate = new Date(BASE_NOW + 300_000).toUTCString()
      expect(parseRateLimitResetHeader({ 'Retry-After': httpDate }, BASE_NOW)).toBe(BASE_NOW + 300_000)
    })

    it('parses x-ratelimit-reset Unix seconds, relative seconds, and IETF ratelimit header', () => {
      const targetSec = Math.floor((BASE_NOW + 2_700_000) / 1000)
      expect(parseRateLimitResetHeader({
        'X-RateLimit-Reset': String(targetSec),
      }, BASE_NOW)).toBe(targetSec * 1000)
      expect(parseRateLimitResetHeader({ 'ratelimit-reset': '90' }, BASE_NOW)).toBe(BASE_NOW + 90_000)
      expect(parseRateLimitResetHeader({ ratelimit: '"core";r=0;t=180' }, BASE_NOW)).toBe(BASE_NOW + 180_000)
    })
  })

  describe('extractRateLimitResetAt', () => {
    it('extracts resetAt from forges REST and GraphQL RateLimitedError instances', () => {
      const resetAt = new Date(BASE_NOW + 6_300_000)
      const restError = new RateLimitedError('Rate limited by the forge', 403, '', { resetAt })
      expect(extractRateLimitResetAt(restError, BASE_NOW)).toBe(resetAt.getTime())

      const gqlError = new RateLimitedError('GraphQL request failed: API rate limit already exceeded', 200, '', { resetAt })
      expect(extractRateLimitResetAt(gqlError, BASE_NOW)).toBe(resetAt.getTime())
    })

    it('extracts resetAt from retryAfter, response headers, or nested cause', () => {
      expect(extractRateLimitResetAt({ retryAfter: 60 }, BASE_NOW)).toBe(BASE_NOW + 60_000)
      expect(extractRateLimitResetAt({ retryAfterMs: 45_000 }, BASE_NOW)).toBe(BASE_NOW + 45_000)

      const epochSec = Math.floor((BASE_NOW + 1_800_000) / 1000)
      expect(extractRateLimitResetAt({
        response: {
          headers: {
            'x-ratelimit-reset': String(epochSec),
          },
        },
      }, BASE_NOW)).toBe(epochSec * 1000)

      const wrapped = new Error('Rate limited', {
        cause: new RateLimitedError('Rate limited by the forge', 403, '', {
          resetAt: new Date(BASE_NOW + 900_000),
        }),
      })
      expect(extractRateLimitResetAt(wrapped, BASE_NOW)).toBe(BASE_NOW + 900_000)
      expect(extractRateLimitResetAt(new Error('network down'), BASE_NOW)).toBeUndefined()
    })
  })
})
