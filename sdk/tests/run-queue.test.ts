import { after, test } from 'node:test'
import assert from 'node:assert/strict'

import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { readLimits } from '../src/server/config.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'
import { SETTINGS } from '../src/manage/settings/schema.ts'

const spec = (name: string, weight?: number): AgentSpec => ({
  name,
  description: name,
  buildPrompt: (task) => task,
  overrides: {},
  ...(weight === undefined ? {} : { weight }),
})

const services: { shutdown(): void }[] = []
// Streams a test leaves open would keep their timeout timers, and so the process, alive.
after(() => services.forEach((service) => service.shutdown()))

/** Streams that stay open until the test releases them by task name; also records which tasks started. */
function harness(options: { maxConcurrent?: number; maxQueued?: number; timeoutMs?: number } = {}) {
  const gates = new Map<string, () => void>()
  const started: string[] = []
  const stream: AgentStream = async function* ({ prompt, signal }) {
    started.push(prompt)
    await new Promise<void>((resolve) => {
      gates.set(prompt, resolve)
      signal.addEventListener('abort', () => resolve())
    })
    if (signal.aborted) throw new Error('aborted')
    yield { kind: 'result', ok: true, text: `done ${prompt}` }
  }
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry: createRegistry([spec('light'), spec('heavy', 2), spec('huge', 99)]),
    stream,
    log: () => {},
    ...options,
  })
  services.push(service)
  const finish = async (task: string) => {
    gates.get(task)?.()
    await new Promise((r) => setTimeout(r, 5))
  }
  return { service, started, finish }
}

const tick = () => new Promise((r) => setTimeout(r, 5))

test('runs beyond the concurrency limit wait in a queue and start in order', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 2 })
  const a = h.service.start('light', 'a')
  const b = h.service.start('light', 'b')
  const c = h.service.start('light', 'c')
  await tick()

  assert.equal(h.service.get(a.id).status, 'running')
  assert.equal(h.service.get(b.id).status, 'queued')
  assert.equal(h.service.get(c.id).status, 'queued')
  assert.deepEqual(h.started, ['a'])

  await h.finish('a')
  assert.equal(h.service.get(a.id).status, 'succeeded')
  assert.equal(h.service.get(b.id).status, 'running')
  assert.equal(h.service.get(c.id).status, 'queued')

  await h.finish('b')
  await h.finish('c')
  assert.deepEqual(h.started, ['a', 'b', 'c'])
  assert.equal(h.service.get(c.id).status, 'succeeded')
})

test('a full queue is rejected with 429, and the default keeps the old no-queue behaviour', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 1 })
  h.service.start('light', 'a')
  h.service.start('light', 'b')
  assert.throws(() => h.service.start('light', 'c'), (e: any) => e.statusCode === 429)

  const plain = harness({ maxConcurrent: 1 })
  plain.service.start('light', 'a')
  assert.throws(() => plain.service.start('light', 'b'), (e: any) => e.statusCode === 429)
})

test('a queued run can be cancelled and never starts', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 2 })
  h.service.start('light', 'a')
  const b = h.service.start('light', 'b')
  const c = h.service.start('light', 'c')

  assert.equal(h.service.cancel(b.id).status, 'cancelled')
  assert.equal((await h.service.wait(b.id)).status, 'cancelled')
  await h.finish('a')
  assert.deepEqual(h.started, ['a', 'c'], 'b was skipped')
  assert.equal(h.service.get(c.id).status, 'running')
  await h.finish('c')
})

test('a cancelled queued run frees its place in the queue', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 1 })
  h.service.start('light', 'a')
  const b = h.service.start('light', 'b')
  h.service.cancel(b.id)
  assert.doesNotThrow(() => h.service.start('light', 'c'))
})

test('capacity is counted by weight, in first-come order', async () => {
  const h = harness({ maxConcurrent: 2, maxQueued: 5 })
  const a = h.service.start('light', 'a')
  const b = h.service.start('heavy', 'b') // needs both slots
  const c = h.service.start('light', 'c') // must not jump ahead of b
  await tick()

  assert.equal(h.service.get(a.id).status, 'running')
  assert.equal(h.service.get(b.id).status, 'queued')
  assert.equal(h.service.get(c.id).status, 'queued')

  await h.finish('a')
  assert.equal(h.service.get(b.id).status, 'running')
  assert.equal(h.service.get(c.id).status, 'queued')
  await h.finish('b')
  assert.equal(h.service.get(c.id).status, 'running')
  await h.finish('c')
})

test('a run heavier than the whole capacity still runs, alone', async () => {
  const h = harness({ maxConcurrent: 2, maxQueued: 1 })
  const huge = h.service.start('huge', 'x')
  await tick()
  assert.equal(h.service.get(huge.id).status, 'running')
  h.service.start('light', 'y')
  assert.equal(h.service.get(huge.id).status, 'running')
  await h.finish('x')
  await h.finish('y')
})

test('the timeout starts when a run starts, not while it waits', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 1, timeoutMs: 60 })
  h.service.start('light', 'a')
  const b = h.service.start('light', 'b')
  await new Promise((r) => setTimeout(r, 40))
  await h.finish('a') // a ends before its own deadline, b starts now
  await new Promise((r) => setTimeout(r, 40)) // b has waited 85 ms in total, but has run for only ~40
  assert.equal(h.service.get(b.id).status, 'running')
  await h.finish('b')
})

test('shutdown cancels queued runs too', async () => {
  const h = harness({ maxConcurrent: 1, maxQueued: 2 })
  const a = h.service.start('light', 'a')
  const b = h.service.start('light', 'b')
  h.service.shutdown()
  assert.equal(h.service.get(a.id).status, 'cancelled')
  assert.equal(h.service.get(b.id).status, 'cancelled')
  await tick()
  assert.deepEqual(h.started, ['a'])
})

test('readLimits uses safe defaults and rejects values outside the allowed range', () => {
  assert.deepEqual(readLimits({}), { maxConcurrent: 2, maxQueued: 20, maxBatchCostUsd: 8 })
  assert.deepEqual(readLimits({ AGENT_MAX_CONCURRENT: '4', AGENT_MAX_QUEUED: '0', AGENT_MAX_BATCH_USD: '3' }), { maxConcurrent: 4, maxQueued: 0, maxBatchCostUsd: 3 })
  for (const bad of [{ AGENT_MAX_CONCURRENT: '0' }, { AGENT_MAX_CONCURRENT: '9' }, { AGENT_MAX_CONCURRENT: 'x' }, { AGENT_MAX_QUEUED: '101' }, { AGENT_MAX_QUEUED: '-1' }, { AGENT_MAX_BATCH_USD: '0' }]) {
    assert.throws(() => readLimits(bad), /AGENT_MAX/, JSON.stringify(bad))
  }
})

test('the panel can edit both limits, with validation', () => {
  for (const key of ['AGENT_MAX_CONCURRENT', 'AGENT_MAX_QUEUED', 'AGENT_MAX_BATCH_USD']) {
    const def = SETTINGS.find((s) => s.key === key)
    assert.ok(def, key)
    assert.deepEqual(def.restarts, ['api'])
    assert.equal(def.secret, false)
    assert.equal(def.validate('3'), undefined)
    assert.ok(def.validate('abc'))
    assert.ok(def.validate('1000'))
  }
})
