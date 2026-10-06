import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { ClientError, type AgentClient } from '../src/client/client.ts'
import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createRegistry } from '../src/registry/agents.ts'
import type { Run } from '../src/repositories/run-repo.ts'

const TOKEN = 'manage-test-token-0123456789abcdef0123'
const AGENT = '---\nname: planner\ndescription: Plans things.\ntools: Read, Grep, Glob\nmodel: opus\n---\n\nYou are a planner.\n'
const RUN: Run = { id: 'run-1', agent: 'planner', task: 't', status: 'running', createdAt: 1 }

let root: string
let server: Server
let base: string
let clientCalls: string[]
let failWith: Error | undefined

const fakeClient: AgentClient = {
  listAgents: async () => [],
  startRun: async (agent, task) => {
    clientCalls.push(`start ${agent} ${task}`)
    if (failWith) throw failWith
    return RUN
  },
  listRuns: async () => [],
  getRun: async (id) => ({ ...RUN, id, status: 'succeeded', result: 'done' }),
  cancelRun: async (id) => ({ ...RUN, id, status: 'cancelled' }),
  streamEvents: async function* () {},
}

function listen(client?: AgentClient, extra: object = {}): Promise<{ server: Server; base: string }> {
  const s = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '+ x' } }),
    registry: createRegistry(),
    client,
    token: TOKEN,
    log: () => {},
    ...extra,
  })
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve({ server: s, base: `http://127.0.0.1:${(s.address() as AddressInfo).port}` })))
}

const auth = { authorization: `Bearer ${TOKEN}` }
const json = { ...auth, 'content-type': 'application/json' }

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-server-'))
  fs.mkdirSync(path.join(root, 'agents'))
  fs.mkdirSync(path.join(root, 'skills'))
  fs.mkdirSync(path.join(root, 'commands'))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), AGENT)
  ;({ server, base } = await listen(fakeClient))
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})

const get = (p: string, headers: Record<string, string> = auth) => fetch(base + p, { headers })
const send = (method: string, p: string, body: unknown, headers: Record<string, string> = json) =>
  fetch(base + p, { method, headers, body: JSON.stringify(body) })

test('the UI files are public and carry a strict content security policy', async () => {
  for (const p of ['/', '/js/core.js', '/js/commands.js', '/css/base.css', '/js/views/settings.js', '/favicon.svg']) {
    const res = await get(p, {})
    assert.equal(res.status, 200, p)
    const csp = res.headers.get('content-security-policy') ?? ''
    assert.match(csp, /default-src 'none'/)
    assert.match(csp, /script-src 'self'/)
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/)
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
  assert.match((await get('/', {})).headers.get('content-type') ?? '', /text\/html/)
})

test('every API route needs the token', async () => {
  for (const p of ['/api/meta', '/api/items', '/api/items/agent/planner', '/api/runs/run-1']) {
    assert.equal((await get(p, {})).status, 401, p)
    assert.equal((await get(p, { authorization: 'Bearer wrong' })).status, 401, p)
  }
  assert.equal((await get('/nope', {})).status, 401)
})

test('non-local Host headers are rejected', async () => {
  const { request } = await import('node:http')
  const status = await new Promise<number>((resolve) => {
    const url = new URL(base)
    request({ host: url.hostname, port: url.port, path: '/', headers: { host: 'evil.example' } }, (res) => resolve(res.statusCode ?? 0)).end()
  })
  assert.equal(status, 403)
})

test('meta lists tools, risky tools, models and the editable schema', async () => {
  const { data } = (await (await get('/api/meta')).json()) as { data: Record<string, unknown> }
  assert.ok((data.tools as string[]).includes('Read'))
  assert.ok((data.riskyTools as string[]).includes('Bash'))
  assert.deepEqual((data.agents as { name: string }[]).map((a) => a.name).sort(), ['architect', 'planner'])
  assert.equal(data.runsEnabled, true)
  assert.deepEqual((data.unavailableAgents as { name: string }[]).map((u) => u.name).sort(), ['claude-code-guide', 'statusline-setup', 'web-fetch'])
  assert.ok((data.schema as Record<string, unknown>).agent)
})

test('list, get and diff', async () => {
  const list = (await (await get('/api/items')).json()) as { data: { name: string }[] }
  assert.deepEqual(list.data.map((i) => i.name), ['planner'])
  const item = (await (await get('/api/items/agent/planner')).json()) as { data: { etag: string; body: string } }
  assert.equal(item.data.body, 'You are a planner.')
  const diff = (await (await get('/api/items/agent/planner/diff')).json()) as { data: { diff: string } }
  assert.equal(diff.data.diff, '+ x')
  assert.equal((await get('/api/items/agent/missing')).status, 404)
  assert.equal((await get('/api/items/agent/..%2F..%2Fetc')).status, 404)
})

test('PUT saves, answers 409 for a stale etag and 422 for invalid results', async () => {
  const first = (await (await get('/api/items/agent/planner')).json()) as { data: { etag: string } }
  const ok = await send('PUT', '/api/items/agent/planner', { etag: first.data.etag, fields: { model: 'sonnet' } })
  assert.equal(ok.status, 200)
  assert.match(fs.readFileSync(path.join(root, 'agents/planner.md'), 'utf8'), /model: sonnet/)

  const stale = await send('PUT', '/api/items/agent/planner', { etag: first.data.etag, fields: { model: 'haiku' } })
  assert.equal(stale.status, 409)

  const fresh = (await (await get('/api/items/agent/planner')).json()) as { data: { etag: string } }
  const risky = await send('PUT', '/api/items/agent/planner', { etag: fresh.data.etag, fields: { tools: ['Bash'] } })
  assert.equal(risky.status, 422)
  assert.match(((await risky.json()) as { error: string }).error, /confirmation/)
})

test('state-changing requests from another origin are refused, same-origin ones pass', async () => {
  const { data } = (await (await get('/api/items/agent/planner')).json()) as { data: { etag: string } }
  const body = { etag: data.etag, fields: { color: 'blue' } }
  const foreign = await send('PUT', '/api/items/agent/planner', body, { ...json, origin: 'http://evil.example' })
  assert.equal(foreign.status, 403)
  const same = await send('PUT', '/api/items/agent/planner', body, { ...json, origin: base })
  assert.equal(same.status, 200)
})

test('JSON content type is required for writes', async () => {
  const res = await fetch(base + '/api/items/agent', { method: 'POST', headers: { ...auth, 'content-type': 'text/plain' }, body: '{}' })
  assert.equal(res.status, 415)
})

test('POST creates a read-only item and 409s on a duplicate', async () => {
  const spec = { name: 'sql-reviewer', description: 'Reviews SQL migrations. Use PROACTIVELY when a migration changes.', role: 'a migration reviewer', process: ['Read it'] }
  const created = await send('POST', '/api/items/agent', spec)
  assert.equal(created.status, 201)
  assert.ok(fs.existsSync(path.join(root, 'agents/sql-reviewer.md')))
  assert.equal((await send('POST', '/api/items/agent', spec)).status, 409)
  assert.equal((await send('POST', '/api/items/hook', spec)).status, 404)
})

test('oversized bodies are refused with 413', async () => {
  const res = await send('PUT', '/api/items/agent/planner', { etag: 'x', body: 'a'.repeat(400_000) })
  assert.equal(res.status, 413)
})

test('runs: start, poll and cancel through the agent API client', async () => {
  clientCalls = []
  failWith = undefined
  const started = await send('POST', '/api/runs', { agent: 'planner', task: 'plan it' })
  assert.equal(started.status, 202)
  assert.deepEqual(clientCalls, ['start planner plan it'])
  assert.equal(((await (await get('/api/runs/run-1')).json()) as { data: { status: string } }).data.status, 'succeeded')
  assert.equal(((await (await fetch(base + '/api/runs/run-1', { method: 'DELETE', headers: auth })).json()) as { data: { status: string } }).data.status, 'cancelled')
})

test('runs validate the agent against the registry and the task before calling the API', async () => {
  clientCalls = []
  assert.equal((await send('POST', '/api/runs', { agent: 'unknown', task: 'x' })).status, 404)
  assert.equal((await send('POST', '/api/runs', { agent: 'planner', task: '   ' })).status, 400)
  assert.equal((await send('POST', '/api/runs', { agent: 'planner', task: 'x'.repeat(10_001) })).status, 400)
  assert.deepEqual(clientCalls, [])
})

test('runs map API failures to useful statuses without leaking details', async () => {
  failWith = new ClientError(0, 'Cannot reach http://127.0.0.1:8787. Is the server running? Start it with: npm run sdk:serve')
  const down = await send('POST', '/api/runs', { agent: 'planner', task: 'x' })
  assert.equal(down.status, 502)
  assert.match(((await down.json()) as { error: string }).error, /npm run sdk:serve/)

  failWith = new ClientError(429, 'Too many active runs')
  assert.equal((await send('POST', '/api/runs', { agent: 'planner', task: 'x' })).status, 429)

  failWith = new Error('secret /Users/x/.env')
  const other = await send('POST', '/api/runs', { agent: 'planner', task: 'x' })
  assert.equal(other.status, 500)
  assert.doesNotMatch(await other.text(), /secret/)
  failWith = undefined
})

test('without an agent API client the run routes answer 503 and meta says so', async () => {
  const off = await listen(undefined)
  try {
    const res = await fetch(off.base + '/api/runs', { method: 'POST', headers: json, body: JSON.stringify({ agent: 'planner', task: 'x' }) })
    assert.equal(res.status, 503)
    const meta = (await (await fetch(off.base + '/api/meta', { headers: auth })).json()) as { data: { runsEnabled: boolean } }
    assert.equal(meta.data.runsEnabled, false)
  } finally {
    off.server.closeAllConnections()
    off.server.close()
  }
})

test('requests without a valid token are rate limited separately', async () => {
  const limited = await listen(fakeClient, { anonRateLimit: { max: 2, windowMs: 60_000 } })
  try {
    const statuses = []
    for (let i = 0; i < 4; i += 1) statuses.push((await fetch(limited.base + '/api/items')).status)
    assert.deepEqual(statuses, [401, 401, 429, 429])
    assert.equal((await fetch(limited.base + '/api/items', { headers: auth })).status, 200)
  } finally {
    limited.server.closeAllConnections()
    limited.server.close()
  }
})

test('loading the panel files never uses up the budget for unauthenticated probes', async () => {
  const limited = await listen(fakeClient, { anonRateLimit: { max: 2, windowMs: 60_000 } })
  try {
    for (let i = 0; i < 6; i += 1) assert.equal((await fetch(limited.base + '/')).status, 200)
    assert.equal((await fetch(limited.base + '/js/main.js')).status, 200)
    assert.equal((await fetch(limited.base + '/api/items')).status, 401)
  } finally {
    limited.server.closeAllConnections()
    limited.server.close()
  }
})
