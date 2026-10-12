import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { ClientError, type AgentClient, type BatchClient } from '../src/client/client.ts'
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

const BATCH = { id: 'b-1', createdAt: 1, status: 'running' as const, items: [{ agent: 'planner', task: 't', runId: 'r1', status: 'running' as const }, { agent: 'architect', task: 't', runId: 'r2', status: 'running' as const }] }
const fakeClient: AgentClient & BatchClient = {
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
  startBatch: async (agents, task, opts) => (clientCalls.push(`batch ${agents.join(',')} ${task}${opts?.talk ? ' talk' : ''}${opts?.write ? ' write' : ''}${opts?.merge ? ` merge:${opts.merge}` : ''}`), BATCH),
  getBatch: async () => BATCH,
  cancelBatch: async () => ({ ...BATCH, status: 'cancelled' as const }),
  streamBatchEvents: async function* () {},
  startBatchItems: async () => { throw new Error('not used') },
  getBatchBoard: async () => [{ seq: 1, agent: 'planner', text: 'api is v2', at: 1 }],
  getBatchChanges: async () => [{ path: 'src/a.ts', agent: 'planner', kind: 'edit' as const, at: 1 }],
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

test('the agent graph route returns the agent files as nodes and needs the token', async () => {
  assert.equal((await get('/api/graph/agents', {})).status, 401)
  const { data } = (await (await get('/api/graph/agents')).json()) as { data: { nodes: { id: string; role: string; risky: boolean }[]; edges: unknown[]; missing: unknown[] } }
  const planner = data.nodes.find((n) => n.id === 'planner')
  assert.equal(planner?.role, 'agent')
  assert.equal(planner?.risky, false)
  assert.deepEqual(data.edges, [])
  assert.deepEqual(data.missing, [])
})

test('the agent graph adds commands only when asked', async () => {
  fs.writeFileSync(path.join(root, 'commands/plan.md'), '---\ndescription: Plan it.\n---\n\nUses the **planner** agent.\n')
  try {
    const plain = (await (await get('/api/graph/agents')).json()) as { data: { nodes: { id: string; kind: string }[] } }
    assert.deepEqual(plain.data.nodes.filter((n) => n.kind !== 'builtin' && n.kind !== 'unavailable').map((n) => n.id), ['planner'])
    const withCommands = (await (await get('/api/graph/agents?commands=1')).json()) as { data: { nodes: { id: string; kind: string }[]; edges: unknown[] } }
    assert.deepEqual(withCommands.data.nodes.filter((n) => n.kind === 'agent' || n.kind === 'command').map((n) => n.id).sort(), ['/plan', 'planner'])
    assert.deepEqual(withCommands.data.edges, [{ from: '/plan', to: 'planner' }])
  } finally {
    fs.rmSync(path.join(root, 'commands/plan.md'))
  }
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

test('batches: start, read and cancel through the agent API client, with the same checks as single runs', async () => {
  clientCalls = []
  const started = await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'look' })
  assert.equal(started.status, 202)
  assert.deepEqual(clientCalls, ['batch planner,architect look'])
  assert.equal(((await (await get('/api/batches/b-1')).json()) as { data: { id: string } }).data.id, 'b-1')
  const cancelled = await fetch(base + '/api/batches/b-1', { method: 'DELETE', headers: auth })
  assert.equal(((await cancelled.json()) as { data: { status: string } }).data.status, 'cancelled')

  clientCalls = []
  for (const [body, status] of [
    [{ agents: ['planner'], task: 'x' }, 400],
    [{ agents: ['planner', 'planner'], task: 'x' }, 400],
    [{ agents: ['planner', 'ghost'], task: 'x' }, 404],
    [{ agents: ['planner', 'architect'], task: '  ' }, 400],
    [{ agents: ['planner', 'architect'], task: 'x'.repeat(10_001) }, 400],
    [{ agents: 'planner,architect', task: 'x' }, 400],
  ] as const) {
    assert.equal((await send('POST', '/api/batches', body)).status, status, JSON.stringify(body).slice(0, 60))
  }
  assert.deepEqual(clientCalls, [])
})

test('batches are unavailable when the panel has no batch-capable API client', async () => {
  const plain: AgentClient = { ...fakeClient }
  delete (plain as Partial<BatchClient>).startBatch
  const other = await listen(plain)
  const res = await fetch(other.base + '/api/batches', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agents: ['planner', 'architect'], task: 'x' }) })
  assert.equal(res.status, 404)
  other.server.close()
})

import { capabilitiesOf } from '../src/manage/server.ts'

test('the capabilities follow what the panel was started with, and anything that needs the administrator is off without it', () => {
  const store = createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } })
  const base = { store, registry: createRegistry(), token: TOKEN }
  assert.deepEqual(capabilitiesOf(base), { aiEnabled: false, configEditEnabled: false, shellEnabled: false, adminEnabled: false, installEnabled: false, teamsEnabled: false, modelsSyncEnabled: false })

  const admin = { key: 'k', installEnabled: true } as never
  const everything = capabilitiesOf({ ...base, admin, ai: async () => '', configEdit: true, shell: {} as never, teams: { writable: true } as never })
  assert.deepEqual(everything, { aiEnabled: true, configEditEnabled: true, shellEnabled: true, adminEnabled: true, installEnabled: true, teamsEnabled: true, modelsSyncEnabled: false })
  assert.equal(capabilitiesOf({ ...base, admin: { key: 'k', modelSync: {} } as never }).modelsSyncEnabled, true)

  const withoutAdmin = capabilitiesOf({ ...base, ai: async () => '', configEdit: true, teams: { writable: true } as never })
  assert.deepEqual([withoutAdmin.aiEnabled, withoutAdmin.configEditEnabled, withoutAdmin.teamsEnabled], [false, false, false])
})

test('batches: talk and write are passed on, checked, and the board and changes can be read', async () => {
  clientCalls = []
  assert.equal((await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'x', talk: true })).status, 202)
  assert.equal((await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'x', talk: true, write: true })).status, 202)
  assert.deepEqual(clientCalls, ['batch planner,architect x talk', 'batch planner,architect x talk write'])

  clientCalls = []
  for (const body of [
    { agents: ['planner', 'architect'], task: 'x', talk: 'yes' },
    { agents: ['planner', 'architect'], task: 'x', write: true },
    { agents: ['planner', 'architect'], task: 'x', talk: true, write: 1 },
  ]) assert.equal((await send('POST', '/api/batches', body)).status, 400, JSON.stringify(body))
  assert.deepEqual(clientCalls, [])

  const board = (await (await get('/api/batches/b-1/board')).json()) as { data: { text: string }[] }
  assert.equal(board.data[0].text, 'api is v2')
  const changes = (await (await get('/api/batches/b-1/changes')).json()) as { data: { path: string }[] }
  assert.equal(changes.data[0].path, 'src/a.ts')
})

test('batches: merge is passed on after the agent is checked', async () => {
  clientCalls = []
  assert.equal((await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'x', merge: 'planner' })).status, 202)
  assert.deepEqual(clientCalls, ['batch planner,architect x merge:planner'])
  clientCalls = []
  assert.equal((await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'x', merge: 'ghost' })).status, 404)
  assert.equal((await send('POST', '/api/batches', { agents: ['planner', 'architect'], task: 'x', merge: 7 })).status, 400)
  assert.deepEqual(clientCalls, [])
})
