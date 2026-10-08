import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createApiServer, type ApiServerOptions } from '../src/server/server.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createRegistry } from '../src/registry/agents.ts'

const TOKEN = 'test-token-0123456789'

// Tasks containing HANG stay open until the run is aborted.
const seenOverrides: Array<Record<string, unknown>> = []

const stream: AgentStream = async function* ({ prompt, signal, overrides }) {
  seenOverrides.push({ ...overrides })
  if (prompt.includes('HANG')) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  yield { kind: 'text', text: 'thinking' }
  yield { kind: 'result', ok: true, text: 'the plan' }
}

interface Started {
  readonly server: Server
  readonly base: string
}

async function startServer(extra: Partial<ApiServerOptions> = {}): Promise<Started> {
  const registry = createRegistry()
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry,
    stream,
    maxConcurrent: 5,
  })
  const server = createApiServer({ service, registry, token: TOKEN, log: () => {}, ...extra })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

const stop = (server: Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })

async function waitFor(check: () => Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('waitFor timed out')
}

let main: Started
let base: string

before(async () => {
  main = await startServer({ rateLimit: { max: 10_000, windowMs: 60_000 } })
  base = main.base
})

after(() => stop(main.server))

const auth = { authorization: `Bearer ${TOKEN}` }
const json = { ...auth, 'content-type': 'application/json' }

async function call(path: string, init: RequestInit = {}, root = base) {
  const res = await fetch(root + path, init)
  return { res, body: (await res.json().catch(() => undefined)) as any }
}

const startRun = (task: string, wait = false) =>
  call('/agents/planner/runs', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ task, wait }),
  })

test('GET /health is public', async () => {
  const { res, body } = await call('/health')
  assert.equal(res.status, 200)
  assert.equal(body.success, true)
})

test('protected routes reject missing and wrong tokens with 401', async () => {
  assert.equal((await call('/agents')).res.status, 401)
  const bad = await call('/agents', { headers: { authorization: 'Bearer nope' } })
  assert.equal(bad.res.status, 401)
  assert.equal(bad.body.success, false)
})

test('rejects non-local Host headers (DNS rebinding)', async () => {
  const status = await new Promise<number>((resolve, reject) => {
    const url = new URL(base)
    const req = request(
      { host: url.hostname, port: url.port, path: '/health', headers: { host: 'evil.example.com' } },
      (r) => {
        r.resume()
        resolve(r.statusCode ?? 0)
      },
    )
    req.on('error', reject)
    req.end()
  })
  assert.equal(status, 403)
})

test('sends no CORS headers', async () => {
  const { res } = await call('/health')
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

test('GET /agents lists agents', async () => {
  const { res, body } = await call('/agents', { headers: auth })
  assert.equal(res.status, 200)
  assert.ok(body.data.some((a: any) => a.name === 'planner'))
})

test('POST /agents/:name/runs returns 202 and the run can be polled', async () => {
  const created = await startRun('build x')
  assert.equal(created.res.status, 202)
  const id = created.body.data.id

  await waitFor(async () => (await call(`/runs/${id}`, { headers: auth })).body.data.status === 'succeeded')
  const polled = await call(`/runs/${id}`, { headers: auth })
  assert.equal(polled.body.data.result, 'the plan')
})

test('wait mode returns the finished run synchronously', async () => {
  const { res, body } = await startRun('x', true)
  assert.equal(res.status, 200)
  assert.equal(body.data.status, 'succeeded')
})

test('POST validates the body', async () => {
  const empty = await call('/agents/planner/runs', {
    method: 'POST', headers: json, body: JSON.stringify({}),
  })
  assert.equal(empty.res.status, 400)

  const malformed = await call('/agents/planner/runs', {
    method: 'POST', headers: json, body: '{not json',
  })
  assert.equal(malformed.res.status, 400)
})

test('POST ignores client-supplied tool or permission overrides', async () => {
  const { res, body } = await call('/agents/planner/runs', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ task: 'x', wait: true, allowedTools: ['Bash'], permissionMode: 'bypassPermissions' }),
  })
  assert.equal(res.status, 200)
  assert.equal(body.data.status, 'succeeded')

  const used = seenOverrides.at(-1)!
  assert.ok(!(used.allowedTools as string[]).includes('Bash'), 'client tools must not reach the agent')
  assert.equal(used.permissionMode, undefined)
})

test('oversized bodies are rejected with 413', async () => {
  const { res } = await call('/agents/planner/runs', {
    method: 'POST', headers: json, body: JSON.stringify({ task: 'x'.repeat(200_000) }),
  })
  assert.equal(res.status, 413)
})

test('unknown agent is 404, unknown route is 404', async () => {
  const a = await call('/agents/ghost/runs', {
    method: 'POST', headers: json, body: JSON.stringify({ task: 'x' }),
  })
  assert.equal(a.res.status, 404)
  assert.equal((await call('/nope', { headers: auth })).res.status, 404)
})

test('unauthenticated callers learn nothing about which routes exist', async () => {
  assert.equal((await call('/nope')).res.status, 401)
  assert.equal((await call('/runs/anything')).res.status, 401)
})

test('malformed request targets get 400, not 500', async () => {
  const status = await new Promise<number>((resolve, reject) => {
    const url = new URL(base)
    const req = request(
      { host: url.hostname, port: url.port, path: 'http://[', headers: auth },
      (r) => { r.resume(); resolve(r.statusCode ?? 0) },
    )
    req.on('error', reject)
    req.end()
  })
  assert.equal(status, 400)
})

test('GET /runs/:id/events streams SSE until the run ends', async () => {
  const created = await startRun('x')
  const res = await fetch(`${base}/runs/${created.body.data.id}/events`, { headers: auth })

  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const text = await res.text()
  assert.match(text, /event: status/)
  assert.match(text, /thinking/)
  assert.match(text, /"status":"succeeded"/)
})

test('SSE stays open while a run is active and closes when it is cancelled', async () => {
  const created = await startRun('HANG-sse')
  const id = created.body.data.id
  const res = await fetch(`${base}/runs/${id}/events`, { headers: auth })
  const reader = res.body!.getReader()

  let closed = false
  const drained = (async () => {
    while (!(await reader.read()).done) { /* consume */ }
    closed = true
  })()

  await new Promise((r) => setTimeout(r, 100))
  assert.equal(closed, false, 'stream must stay open for an active run')

  await call(`/runs/${id}`, { method: 'DELETE', headers: auth })
  await drained
  assert.equal(closed, true)
})

test('DELETE /runs/:id cancels a running run', async () => {
  const created = await startRun('HANG')
  const id = created.body.data.id
  await waitFor(async () => (await call(`/runs/${id}`, { headers: auth })).body.data.status === 'running')

  const cancelled = await call(`/runs/${id}`, { method: 'DELETE', headers: auth })
  assert.equal(cancelled.res.status, 200)
  assert.equal(cancelled.body.data.status, 'cancelled')

  const again = await call(`/runs/${id}`, { method: 'DELETE', headers: auth })
  assert.equal(again.res.status, 409)
})

test('wait mode cancels the run when the client disconnects', async () => {
  const controller = new AbortController()
  const pending = fetch(`${base}/agents/planner/runs`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ task: 'HANG-disconnect', wait: true }),
    signal: controller.signal,
  }).catch(() => undefined)

  const find = async () =>
    ((await call('/runs', { headers: auth })).body.data as any[]).find((r) => r.task === 'HANG-disconnect')

  await waitFor(async () => (await find())?.status === 'running')
  controller.abort()
  await pending

  await waitFor(async () => (await find())?.status === 'cancelled')
})

test('anonymous traffic cannot exhaust the authenticated rate limit', async () => {
  const limited = await startServer({ anonRateLimit: { max: 2, windowMs: 60_000 } })
  try {
    const statuses = []
    for (let i = 0; i < 3; i++) statuses.push((await call('/health', {}, limited.base)).res.status)
    assert.deepEqual(statuses, [200, 200, 429])

    const authed = await call('/agents', { headers: auth }, limited.base)
    assert.equal(authed.res.status, 200)
  } finally {
    await stop(limited.server)
  }
})

test('authenticated reads have their own, larger budget; writes keep the smaller one', async () => {
  const limited = await startServer({ rateLimit: { max: 2, windowMs: 60_000 } })
  try {
    const reads = []
    for (let i = 0; i < 6; i++) reads.push((await call('/agents', { headers: auth }, limited.base)).res.status)
    assert.deepEqual(reads, [200, 200, 200, 200, 200, 200], 'polling reads do not use up the write budget')

    const writes = []
    for (let i = 0; i < 3; i++) writes.push((await call('/runs/none', { method: 'DELETE', headers: auth }, limited.base)).res.status)
    assert.equal(writes.at(-1), 429)
  } finally {
    await stop(limited.server)
  }
})

test('authenticated requests are rate limited too', async () => {
  const limited = await startServer({ rateLimit: { max: 2, windowMs: 60_000 }, readRateLimit: { max: 2, windowMs: 60_000 } })
  try {
    const statuses = []
    for (let i = 0; i < 3; i++) {
      statuses.push((await call('/agents', { headers: auth }, limited.base)).res.status)
    }
    assert.deepEqual(statuses, [200, 200, 429])
  } finally {
    await stop(limited.server)
  }
})

test('GET /runs lists summaries; the full record, with result, comes from GET /runs/:id', async () => {
  const task = `SUMMARY ${'t'.repeat(500)}`
  const done = await startRun(task, true)
  const id = done.body.data.id as string

  const list = ((await call('/runs', { headers: auth })).body.data as any[]).find((r) => r.id === id)
  assert.ok(list, 'the run is listed')
  assert.equal(list.status, 'succeeded')
  assert.equal(list.result, undefined, 'the list carries no result')
  assert.equal(list.error, undefined)
  assert.ok(list.task.length <= 201, 'the task is shortened in the list')

  const full = (await call(`/runs/${id}`, { headers: auth })).body.data
  assert.equal(full.result, 'the plan')
  assert.equal(full.task, task)
})
