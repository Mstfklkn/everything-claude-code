import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createBatchService, MAX_BATCH_ITEMS, type BatchEvent } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'
import { createApiServer } from '../src/server/server.ts'

const TOKEN = 'test-token-0123456789'
const names = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta', 'eta', 'theta', 'iota']
const specs: AgentSpec[] = names.map((name) => ({ name, description: name, buildPrompt: (task) => `${name}:${task}`, overrides: {} }))

const closers: (() => void)[] = []
after(() => closers.forEach((close) => close()))

/** Tasks containing FAIL end in a failed result, HANG stay open until aborted. */
const stream: AgentStream = async function* ({ prompt, signal }) {
  if (prompt.includes('HANG')) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  yield { kind: 'tool', name: 'Read' }
  yield prompt.includes('FAIL') ? { kind: 'result', ok: false, text: 'nope' } : { kind: 'result', ok: true, text: `result of ${prompt}` }
}

function build(options: { maxConcurrent?: number; maxQueued?: number; maxBatches?: number; maxCostUsd?: number } = {}) {
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8, ...options })
  const batches = createBatchService({ runs, ...(options.maxBatches && { maxBatches: options.maxBatches }), ...(options.maxCostUsd && { maxCostUsd: options.maxCostUsd }) })
  closers.push(() => runs.shutdown())
  return { runs, batches }
}

const items = (...tasks: string[]) => tasks.map((task, i) => ({ agent: names[i], task }))

test('a batch starts every item at once and reports each result', async () => {
  const { batches } = build()
  const started = batches.start(items('a', 'b', 'c'))
  assert.equal(started.items.length, 3)
  assert.ok(started.items.every((item) => item.runId))

  const done = await batches.wait(started.id)
  assert.equal(done.status, 'succeeded')
  assert.deepEqual(done.items.map((i) => i.result), ['result of alpha:a', 'result of beta:b', 'result of gamma:c'])
  assert.deepEqual(batches.get(started.id), done)
})

test('one failing item makes the batch partial, all failing makes it failed', async () => {
  const { batches } = build()
  const partial = await batches.wait(batches.start(items('a', 'FAIL')).id)
  assert.equal(partial.status, 'partial')
  assert.equal(partial.items[1].error, 'nope')

  const failed = await batches.wait(batches.start(items('FAIL', 'FAIL')).id)
  assert.equal(failed.status, 'failed')
})

test('the number of items is limited and each item is checked', () => {
  const { batches } = build()
  const many = names.slice(0, MAX_BATCH_ITEMS + 1).map((agent) => ({ agent, task: 't' }))
  for (const bad of [[], many, 'x', [{ agent: 'alpha' }], [{ agent: 'alpha', task: '  ' }], [null]]) {
    assert.throws(() => batches.start(bad as never), (e: any) => e.statusCode === 400, JSON.stringify(bad))
  }
})

test('a bad item starts nothing: earlier items are cancelled again', async () => {
  const { batches, runs } = build()
  assert.throws(() => batches.start([{ agent: 'alpha', task: 'HANG' }, { agent: 'ghost', task: 't' }]), (e: any) => e.statusCode === 404)
  assert.ok(runs.list().every((run) => run.status === 'cancelled'))
})

test('a batch that does not fit the queue is rejected as a whole', async () => {
  const { batches, runs } = build({ maxConcurrent: 1, maxQueued: 1 })
  assert.throws(() => batches.start(items('HANG', 'HANG', 'HANG')), (e: any) => e.statusCode === 429)
  assert.ok(runs.list().every((run) => run.status === 'cancelled'))
  assert.equal(batches.list().length, 0)
})

test('cancelling a batch cancels what is still running or waiting', async () => {
  const { batches } = build({ maxConcurrent: 1, maxQueued: 4 })
  const batch = batches.start(items('HANG', 'HANG', 'HANG'))
  const cancelled = batches.cancel(batch.id)
  assert.equal(cancelled.status, 'cancelled')
  assert.ok(cancelled.items.every((i) => i.status === 'cancelled'))
  assert.doesNotThrow(() => batches.cancel(batch.id), 'cancelling twice is fine')
})

test('subscribe forwards every run event tagged with its run and agent, then a final batch status', async () => {
  const { batches } = build()
  const batch = batches.start(items('a', 'b'))
  const events: BatchEvent[] = []
  const finished = new Promise<void>((resolve) =>
    batches.subscribe(batch.id, (event) => {
      events.push(event)
      if (event.data.batch === true) resolve()
    }),
  )
  await finished

  const tagged = events.filter((e) => e.data.batch !== true)
  assert.ok(tagged.every((e) => typeof e.data.runId === 'string' && ['alpha', 'beta'].includes(String(e.data.agent))))
  assert.deepEqual([...new Set(tagged.map((e) => e.data.agent))].sort(), ['alpha', 'beta'])
  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i + 1))
  assert.equal(events.at(-1)?.data.status, 'succeeded')
})

test('subscribe survives a run the store already dropped and still sends the final batch status', async () => {
  const runs = createRunService({ repo: createInMemoryRunRepository({ maxRuns: 1 }), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8 })
  closers.push(() => runs.shutdown())
  const batches = createBatchService({ runs })
  const old = batches.start(items('a'))
  await batches.wait(old.id)
  const long = batches.start(items('HANG'))
  runs.start('alpha', 'b') // pushes the finished run of the first batch out of the one-run store

  const events: BatchEvent[] = []
  let unsubscribe = () => {}
  assert.doesNotThrow(() => {
    unsubscribe = batches.subscribe(old.id, (event) => events.push(event))
  })
  assert.equal(events.filter((e) => e.data.batch === true).length, 1, 'the expired run counts as finished: one final event')
  assert.equal(events.at(-1)?.data.status, 'failed')
  unsubscribe()
  batches.cancel(long.id)
})

test('old finished batches are dropped beyond the limit, running ones never', async () => {
  const { batches } = build({ maxBatches: 2 })
  const first = batches.start(items('a'))
  await batches.wait(first.id)
  const running = batches.start(items('HANG'))
  const third = batches.start(items('c'))
  await batches.wait(third.id)
  batches.start(items('d'))

  assert.throws(() => batches.get(first.id), (e: any) => e.statusCode === 404)
  assert.doesNotThrow(() => batches.get(running.id))
})

// ---- HTTP ---------------------------------------------------------------------------

async function serve(withBatches = true): Promise<{ base: string; server: Server }> {
  const registry = createRegistry(specs)
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry, stream, log: () => {}, maxConcurrent: 8 })
  const batches = createBatchService({ runs })
  const server = createApiServer({ service: runs, registry, token: TOKEN, log: () => {}, ...(withBatches && { batches }) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(() => {
    runs.shutdown()
    server.closeAllConnections()
    server.close()
  })
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

function call(base: string, method: string, path: string, body?: unknown, token: string | null = TOKEN): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, base)
    const req = request(url, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json' } }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : undefined }))
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

test('POST /batches starts a batch; GET shows it; wait returns the final state', async () => {
  const { base } = await serve()
  const created = await call(base, 'POST', '/batches', { items: [{ agent: 'alpha', task: 'a' }, { agent: 'beta', task: 'b' }] })
  assert.equal(created.status, 202)
  assert.equal(created.json.data.items.length, 2)

  const waited = await call(base, 'POST', '/batches', { agents: ['alpha', 'beta'], task: 'same task', wait: true })
  assert.equal(waited.status, 200)
  assert.equal(waited.json.data.status, 'succeeded')
  assert.deepEqual(waited.json.data.items.map((i: any) => i.task), ['same task', 'same task'])

  const got = await call(base, 'GET', `/batches/${created.json.data.id}`)
  assert.equal(got.status, 200)
  assert.equal((await call(base, 'GET', '/batches')).json.data.length, 2)
})

test('POST /batches rejects malformed bodies, unknown agents and anonymous callers', async () => {
  const { base } = await serve()
  assert.equal((await call(base, 'POST', '/batches', { items: 'x' })).status, 400)
  assert.equal((await call(base, 'POST', '/batches', { agents: ['alpha'], task: '' })).status, 400)
  assert.equal((await call(base, 'POST', '/batches', { items: [{ agent: 'ghost', task: 't' }] })).status, 404)
  assert.equal((await call(base, 'POST', '/batches', { items: [{ agent: 'alpha', task: 't' }], wait: 'yes' })).status, 400)
  assert.equal((await call(base, 'POST', '/batches', { items: [{ agent: 'alpha', task: 't' }] }, null)).status, 401)
  assert.equal((await call(base, 'GET', '/batches/nope')).status, 404)
})

test('only agent and task are read from the body: tools and budgets cannot be set', async () => {
  const { base } = await serve()
  const res = await call(base, 'POST', '/batches', { items: [{ agent: 'alpha', task: 'a', allowedTools: ['Bash'], maxBudgetUsd: 99 }], tools: ['Bash'] })
  assert.equal(res.status, 202)
  assert.deepEqual(Object.keys(res.json.data.items[0]).sort(), ['agent', 'runId', 'status', 'task'])
})

test('DELETE /batches/:id cancels, and without a batch service the routes do not exist', async () => {
  const { base } = await serve()
  const created = await call(base, 'POST', '/batches', { items: [{ agent: 'alpha', task: 'HANG' }] })
  const cancelled = await call(base, 'DELETE', `/batches/${created.json.data.id}`)
  assert.equal(cancelled.status, 200)
  assert.equal(cancelled.json.data.status, 'cancelled')

  const plain = await serve(false)
  assert.equal((await call(plain.base, 'POST', '/batches', { items: [] })).status, 404)
})

test('GET /batches/:id/events streams every run and ends with the batch status', async () => {
  const { base } = await serve()
  const created = await call(base, 'POST', '/batches', { agents: ['alpha', 'beta'], task: 'go' })
  const text = await new Promise<string>((resolve, reject) => {
    const req = request(new URL(`/batches/${created.json.data.id}/events`, base), { headers: { authorization: `Bearer ${TOKEN}` } }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => resolve(data))
    })
    req.on('error', reject)
    req.end()
  })
  assert.match(text, /"agent":"alpha"/)
  assert.match(text, /"agent":"beta"/)
  assert.match(text, /"batch":true,"status":"succeeded"/)
  assert.equal((await call(base, 'GET', '/batches/nope/events')).status, 404)
})

test('a batch whose worst-case cost is over the limit is refused before anything starts', async () => {
  const { batches, runs } = build({ maxCostUsd: 2 })
  assert.doesNotThrow(() => batches.start(items('a', 'b')), 'two runs at the 1 USD default fit exactly')
  const before = runs.list().length
  assert.throws(() => batches.start(items('a', 'b', 'c')), (e: any) => e.statusCode === 400 && /3 USD.*limit is 2 USD/.test(e.message))
  assert.equal(runs.list().length, before, 'nothing was started')
})

test('an agent with its own budget cap counts with that cap', () => {
  const pricey: AgentSpec = { name: 'pricey', description: 'p', buildPrompt: (t) => t, overrides: { maxBudgetUsd: 3 } }
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry([pricey, ...specs]), stream, log: () => {}, maxConcurrent: 8 })
  closers.push(() => runs.shutdown())
  assert.equal(runs.costCeilingUsd('pricey'), 3)
  assert.equal(runs.costCeilingUsd('alpha'), 1)
  assert.throws(() => runs.costCeilingUsd('ghost'), (e: any) => e.statusCode === 404)
  const batches = createBatchService({ runs, maxCostUsd: 5 })
  assert.throws(() => batches.start([{ agent: 'pricey', task: 'a' }, { agent: 'pricey', task: 'b' }]), (e: any) => e.statusCode === 400)
})
