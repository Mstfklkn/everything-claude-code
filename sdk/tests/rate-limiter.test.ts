import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRateLimiter } from '../src/server/middleware/rate-limit.ts'

test('allows requests up to the limit then blocks', () => {
  const limiter = createRateLimiter({ max: 2, windowMs: 1000, now: () => 0 })
  assert.equal(limiter.allow('k'), true)
  assert.equal(limiter.allow('k'), true)
  assert.equal(limiter.allow('k'), false)
})

test('window expiry frees capacity', () => {
  let t = 0
  const limiter = createRateLimiter({ max: 1, windowMs: 1000, now: () => t })
  assert.equal(limiter.allow('k'), true)
  assert.equal(limiter.allow('k'), false)
  t = 1001
  assert.equal(limiter.allow('k'), true)
})

test('keys are tracked independently', () => {
  const limiter = createRateLimiter({ max: 1, windowMs: 1000, now: () => 0 })
  assert.equal(limiter.allow('a'), true)
  assert.equal(limiter.allow('b'), true)
})
