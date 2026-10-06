export interface RateLimiterOptions {
  readonly max: number
  readonly windowMs: number
  readonly now?: () => number
}

export interface RateLimiter {
  allow(key: string): boolean
}

/** Sliding-window limiter kept in memory; timestamp lists are replaced, never mutated. */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { max, windowMs } = options
  const now = options.now ?? Date.now
  const hits = new Map<string, readonly number[]>()

  return {
    allow(key) {
      const current = now()
      const recent = (hits.get(key) ?? []).filter((t) => current - t < windowMs)

      if (recent.length >= max) {
        hits.set(key, recent)
        return false
      }
      hits.set(key, [...recent, current])
      return true
    },
  }
}
