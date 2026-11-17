import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRunService, type AgentStream } from '../src/services/run-service.ts'
import { MAX_MESSAGES_PER_RUN, MAX_RESULT_CHARS } from '../src/services/run-executor.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createRegistry } from '../src/registry/agents.ts'
import type { LogFn } from '../src/lib/logger.ts'

function build(
  stream: AgentStream,
  opts: { maxConcurrent?: number; timeoutMs?: number; log?: LogFn } = {},
) {
  return createRunService({
    repo: createInMemoryRunRepository(),
    registry: createRegistry(),
    stream,
    log: () => {},
    ...opts,
  })
}

const happy: AgentStream = async function* () {
  yield { kind: 'text', text: 'working' }
  yield { kind: 'result', ok: true, text: 'plan ready' }
}

// Stream that stays open until aborted.
const hanging: AgentStream = async function* ({ signal }) {
  await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
  throw new Error('aborted')
}

test('start rejects unknown agents with 404', () => {
  const svc = build(happy)
  assert.throws(() => svc.start('ghost', 'task'), (e: any) => e.statusCode === 404)
})

test('start rejects empty tasks with 400', () => {
  const svc = build(happy)
  assert.throws(() => svc.start('planner', '  '), (e: any) => e.statusCode === 400)
})

test('a run completes and stores the result', async () => {
  const svc = build(happy)
  const queued = svc.start('planner', 'build x')
  assert.equal(queued.status, 'queued')

  const done = await svc.wait(queued.id)

  assert.equal(done.status, 'succeeded')
  assert.equal(done.result, 'plan ready')
  assert.ok(done.finishedAt !== undefined)
})

test('the agent prompt is built from the registry spec', async () => {
  let seen = ''
  const svc = build(async function* ({ prompt }) {
    seen = prompt
    yield { kind: 'result', ok: true, text: 'ok' }
  })
  await svc.wait(svc.start('planner', 'build x').id)
  assert.match(seen, /planner subagent/)
  assert.match(seen, /build x/)
})

test('a failing stream marks the run failed with a generic client message', async () => {
  const logged: unknown[] = []
  const svc = build(
    async function* () {
      throw new Error('boom: /Users/me/.ssh/secret')
    },
    { log: (_level, _msg, ctx) => logged.push(ctx) },
  )
  const done = await svc.wait(svc.start('planner', 't').id)

  assert.equal(done.status, 'failed')
  assert.equal(done.error, 'Agent run failed')
  assert.match(JSON.stringify(logged), /boom/, 'details are logged server-side')
})

test('an unsuccessful result marks the run failed', async () => {
  const svc = build(async function* () {
    yield { kind: 'result', ok: false, text: 'Agent stopped: error_max_turns' }
  })
  const done = await svc.wait(svc.start('planner', 't').id)

  assert.equal(done.status, 'failed')
  assert.match(done.error ?? '', /max_turns/)
})

test('cancel aborts a running run', async () => {
  const svc = build(hanging)
  const run = svc.start('planner', 't')
  await new Promise((r) => setImmediate(r))

  const cancelled = svc.cancel(run.id)
  const done = await svc.wait(run.id)

  assert.equal(cancelled.status, 'cancelled')
  assert.equal(done.status, 'cancelled')
})

test('cancelling a finished run returns 409', async () => {
  const svc = build(happy)
  const run = svc.start('planner', 't')
  await svc.wait(run.id)
  assert.throws(() => svc.cancel(run.id), (e: any) => e.statusCode === 409)
})

test('start enforces the concurrency limit with 429', async () => {
  const svc = build(hanging, { maxConcurrent: 1 })
  const first = svc.start('planner', 'a')

  assert.throws(() => svc.start('planner', 'b'), (e: any) => e.statusCode === 429)

  svc.cancel(first.id)
  await svc.wait(first.id)
  await new Promise((r) => setImmediate(r)) // the aborted stream stops, releasing the slot
  assert.doesNotThrow(() => svc.cancel(svc.start('planner', 'c').id))
})

test('runs time out and fail', async () => {
  const svc = build(hanging, { timeoutMs: 20 })
  const done = await svc.wait(svc.start('planner', 't').id)

  assert.equal(done.status, 'failed')
  assert.match(done.error ?? '', /timed out/i)
})

test('subscribe replays history and ends with a terminal status event', async () => {
  const svc = build(happy)
  const run = svc.start('planner', 't')
  await svc.wait(run.id)

  const seen: string[] = []
  svc.subscribe(run.id, (e) => seen.push(`${e.type}:${e.data.status ?? e.data.text ?? ''}`))

  assert.equal(seen[0], 'status:queued')
  assert.ok(seen.includes('message:working'))
  assert.equal(seen.at(-1), 'status:succeeded')
})

test('subscribe receives live events and can unsubscribe', async () => {
  const svc = build(happy)
  const run = svc.start('planner', 't')
  const seen: number[] = []
  const off = svc.subscribe(run.id, (e) => seen.push(e.seq))
  await svc.wait(run.id)
  off()

  assert.ok(seen.length >= 3)
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b))
})

test('get throws 404 for unknown runs', () => {
  const svc = build(happy)
  assert.throws(() => svc.get('nope'), (e: any) => e.statusCode === 404)
})

// Stream that ends quietly (no throw) once aborted.
const silentOnAbort: AgentStream = async function* ({ signal }) {
  await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
}

test('a timeout is reported as a timeout even if the stream ends without throwing', async () => {
  const svc = build(silentOnAbort, { timeoutMs: 20 })
  const done = await svc.wait(svc.start('planner', 't').id)

  assert.equal(done.status, 'failed')
  assert.match(done.error ?? '', /timed out/i)
})

test('a cancelled run keeps its slot until the stream actually stops', async () => {
  let release!: () => void
  const stubborn: AgentStream = async function* () {
    await new Promise<void>((resolve) => { release = resolve }) // ignores abort
    yield { kind: 'text', text: 'late' }
  }
  const svc = build(stubborn, { maxConcurrent: 1 })
  const first = svc.start('planner', 'a')
  await new Promise((r) => setImmediate(r))

  svc.cancel(first.id)
  assert.throws(() => svc.start('planner', 'b'), (e: any) => e.statusCode === 429)

  release()
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))

  const seen: string[] = []
  svc.subscribe(first.id, (e) => seen.push(String(e.data.text ?? e.data.status)))
  assert.ok(!seen.includes('late'), 'no messages after the terminal status')

  const third = svc.start('planner', 'c')
  await new Promise((r) => setImmediate(r))
  svc.cancel(third.id)
  release()
  await svc.wait(third.id)
})

test('a throwing subscriber cannot stop cancel from aborting the agent', async () => {
  let aborted = false
  const watcher: AgentStream = async function* ({ signal }) {
    signal.addEventListener('abort', () => { aborted = true })
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  const svc = build(watcher)
  const run = svc.start('planner', 't')
  svc.subscribe(run.id, (e) => {
    if (e.data.status === 'cancelled') throw new Error('bad subscriber')
  })

  const cancelled = svc.cancel(run.id)
  await svc.wait(run.id)

  assert.equal(cancelled.status, 'cancelled')
  assert.equal(aborted, true)
})

test('a timeout ends the run even if the stream ignores abort, and wait() resolves', async () => {
  const never: AgentStream = async function* () {
    await new Promise<void>(() => {}) // never settles, never honours abort
  }
  const svc = build(never, { timeoutMs: 30, maxConcurrent: 1 })
  const run = svc.start('planner', 't')

  const done = await svc.wait(run.id)

  assert.equal(done.status, 'failed')
  assert.match(done.error ?? '', /timed out/i)
  assert.throws(() => svc.start('planner', 'b'), (e: any) => e.statusCode === 429)
})

test('cancelling after a timeout is a 409', async () => {
  const never: AgentStream = async function* () {
    await new Promise<void>(() => {})
  }
  const svc = build(never, { timeoutMs: 20 })
  const run = svc.start('planner', 't')
  await svc.wait(run.id)

  assert.throws(() => svc.cancel(run.id), (e: any) => e.statusCode === 409)
})

test('shutdown cancels every active run', async () => {
  const svc = build(hanging, { maxConcurrent: 3 })
  const a = svc.start('planner', 'a')
  const b = svc.start('planner', 'b')

  svc.shutdown()

  assert.equal(svc.get(a.id).status, 'cancelled')
  assert.equal(svc.get(b.id).status, 'cancelled')
  await Promise.all([svc.wait(a.id), svc.wait(b.id)])
})

test('message events and result text are capped', async () => {
  const svc = build(async function* () {
    for (let i = 0; i < MAX_MESSAGES_PER_RUN + 50; i++) yield { kind: 'text', text: 'x' }
    yield { kind: 'result', ok: true, text: 'r'.repeat(MAX_RESULT_CHARS + 500) }
  })
  const done = await svc.wait(svc.start('planner', 't').id)

  let messages = 0
  svc.subscribe(done.id, (e) => { if (e.type === 'message') messages++ })

  assert.equal(messages, MAX_MESSAGES_PER_RUN)
  assert.equal(done.result?.length, MAX_RESULT_CHARS)
})
