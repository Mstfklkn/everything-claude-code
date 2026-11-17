import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createLocks } from '../src/services/file-locks.ts'

test('the first claim wins, the holder may claim again, others are told who holds it', () => {
  const locks = createLocks({ now: () => 1000, ttlMs: 500 })
  assert.deepEqual(locks.claim('a.ts', 'alpha'), { ok: true })
  assert.deepEqual(locks.claim('a.ts', 'alpha'), { ok: true })
  assert.deepEqual(locks.claim('a.ts', 'beta'), { ok: false, holder: 'alpha', expiresAt: 1500 })
  assert.deepEqual(locks.claim('b.ts', 'beta'), { ok: true })
})

test('a claim runs out after its time and the holder renewing it moves the end', () => {
  let now = 0
  const locks = createLocks({ now: () => now, ttlMs: 100 })
  locks.claim('a.ts', 'alpha')
  now = 90
  locks.claim('a.ts', 'alpha')
  now = 150
  assert.equal(locks.claim('a.ts', 'beta').ok, false)
  now = 191
  assert.deepEqual(locks.claim('a.ts', 'beta'), { ok: true })
})

test('only the holder can release, and a released file can be claimed', () => {
  const locks = createLocks({ now: () => 0 })
  locks.claim('a.ts', 'alpha')
  assert.equal(locks.release('a.ts', 'beta'), false)
  assert.equal(locks.release('a.ts', 'alpha'), true)
  assert.equal(locks.release('a.ts', 'alpha'), false)
  assert.deepEqual(locks.claim('a.ts', 'beta'), { ok: true })
})

test('list shows the live claims only', () => {
  let now = 0
  const locks = createLocks({ now: () => now, ttlMs: 10 })
  locks.claim('a.ts', 'alpha')
  locks.claim('b.ts', 'beta')
  assert.deepEqual(locks.list().map((l) => [l.path, l.owner]), [['a.ts', 'alpha'], ['b.ts', 'beta']])
  now = 11
  assert.deepEqual(locks.list(), [])
})

test('one owner may hold only a limited number of files', () => {
  const locks = createLocks({ now: () => 0, maxPerOwner: 2 })
  assert.equal(locks.claim('a', 'alpha').ok, true)
  assert.equal(locks.claim('b', 'alpha').ok, true)
  assert.deepEqual(locks.claim('c', 'alpha'), { ok: false, holder: 'alpha', expiresAt: 0, tooMany: true })
  assert.equal(locks.claim('a', 'alpha').ok, true, 'renewing is fine')
  assert.equal(locks.claim('c', 'beta').ok, true)
})
