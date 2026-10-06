import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'

const base = { id: 'r1', agent: 'planner', task: 't', status: 'queued' as const, createdAt: 1 }

test('create then get returns the run', () => {
  const repo = createInMemoryRunRepository()
  repo.create(base)
  assert.equal(repo.get('r1')?.task, 't')
  assert.equal(repo.get('missing'), undefined)
})

test('update returns a new object and leaves the old one untouched', () => {
  const repo = createInMemoryRunRepository()
  const original = repo.create(base)

  const updated = repo.update('r1', { status: 'running', startedAt: 5 })

  assert.notEqual(updated, original)
  assert.equal(original.status, 'queued')
  assert.equal(updated.status, 'running')
  assert.equal(repo.get('r1')?.startedAt, 5)
})

test('update throws for unknown runs', () => {
  const repo = createInMemoryRunRepository()
  assert.throws(() => repo.update('nope', { status: 'running' }), /not found/i)
})

test('runs are frozen', () => {
  const repo = createInMemoryRunRepository()
  const run = repo.create(base)
  assert.ok(Object.isFrozen(run))
})

test('appendEvent assigns increasing sequence numbers', () => {
  const repo = createInMemoryRunRepository()
  repo.create(base)

  const a = repo.appendEvent('r1', 'status', { status: 'queued' })
  const b = repo.appendEvent('r1', 'message', { text: 'x' })

  assert.equal(a.seq, 1)
  assert.equal(b.seq, 2)
  assert.deepEqual(repo.events('r1').map((e) => e.seq), [1, 2])
})

test('list returns runs newest first', () => {
  const repo = createInMemoryRunRepository()
  repo.create({ ...base, id: 'a', createdAt: 1 })
  repo.create({ ...base, id: 'b', createdAt: 2 })
  assert.deepEqual(repo.list().map((r) => r.id), ['b', 'a'])
})

test('retention prunes the oldest finished runs and their events, never active ones', () => {
  const repo = createInMemoryRunRepository({ maxRuns: 2 })
  repo.create({ ...base, id: 'old', status: 'succeeded', createdAt: 1 })
  repo.appendEvent('old', 'status', { status: 'succeeded' })
  repo.create({ ...base, id: 'active', status: 'running', createdAt: 2 })

  repo.create({ ...base, id: 'new', status: 'queued', createdAt: 3 })

  assert.equal(repo.get('old'), undefined)
  assert.deepEqual(repo.events('old'), [])
  assert.ok(repo.get('active'))
  assert.ok(repo.get('new'))
})

test('retention keeps everything when no run is finished', () => {
  const repo = createInMemoryRunRepository({ maxRuns: 1 })
  repo.create({ ...base, id: 'a', status: 'running', createdAt: 1 })
  repo.create({ ...base, id: 'b', status: 'running', createdAt: 2 })
  assert.equal(repo.list().length, 2)
})
