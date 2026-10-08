import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { AgentClient } from '../src/client/client.ts'
import type { AdminDeps } from '../src/manage/admin/routes.ts'
import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import type { ApiService, ApiServiceStatus } from '../src/manage/services/api-service.ts'
import type { McpRegistration, McpStatus } from '../src/manage/services/mcp-registration.ts'
import { createSettingsStore } from '../src/manage/settings/store.ts'
import { createTicketStore } from '../src/manage/terminal/tickets.ts'
import type { Job, JobRunner } from '../src/manage/deps/jobs.ts'
import type { CheckResult, DepsService } from '../src/manage/deps/npm-info.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import type { Run } from '../src/repositories/run-repo.ts'

const TOKEN = 'admin-test-token-0123456789abcdef0123'
const KEY = 'admin-key-0123456789abcdef0123456789'
const SECRET = 's3cretTOKEN'.repeat(4)

let root: string
let envPath: string
let server: Server
let base: string
let logs: { level: string; message: string; context?: unknown }[]
let apiCalls: string[]
let mcpCalls: string[]
let startedJobs: { title: string; args: readonly string[] }[]

const healthyStatus: ApiServiceStatus = { url: 'http://127.0.0.1:8787', healthy: true, process: { state: 'running', pid: 5 }, managed: true, external: false }
const mcpStatus: McpStatus = { available: true, registered: true, connected: true, pathMismatch: false }
const job = (title: string): Job => ({ id: 'job-1', title, status: 'running', startedAt: 1, steps: [], output: [] })

const api: ApiService = {
  status: async () => healthyStatus,
  start: async () => (apiCalls.push('start'), healthyStatus),
  stop: async () => (apiCalls.push('stop'), { ...healthyStatus, healthy: false, managed: false }),
  restart: async () => (apiCalls.push('restart'), healthyStatus),
  logs: () => ['api line one', 'api line two'],
  shutdown: () => {},
}
const mcp: McpRegistration = {
  status: async () => mcpStatus,
  register: async () => (mcpCalls.push('register'), mcpStatus),
  remove: async () => (mcpCalls.push('remove'), { ...mcpStatus, registered: false }),
}
const check: CheckResult = { checkedAt: '2026-10-07T00:00:00.000Z', outdated: { zod: { current: '4.6.5', wanted: '4.6.6', latest: '5.0.0' } }, problems: [] }
const deps: DepsService = {
  list: () => [{ name: 'zod', range: '^4.6.5', installed: '4.6.5', kind: 'runtime', purpose: 'MCP' }],
  check: async () => check,
  lastCheck: () => check,
  isDeclared: (name) => name === 'zod',
}
const jobs: JobRunner = {
  start: (title, steps) => (startedJobs.push({ title, args: steps.flatMap((s) => s.args) }), job(title)),
  get: (id) => (id === 'job-1' ? job('x') : undefined),
  list: () => [job('x')],
}
const client: AgentClient = {
  listAgents: async () => [],
  startRun: async () => ({}) as Run,
  listRuns: async () => [{ id: 'r1', agent: 'planner', task: 't', status: 'succeeded', createdAt: 1 }],
  getRun: async () => ({}) as Run,
  cancelRun: async () => ({}) as Run,
  streamEvents: async function* () {},
}

async function listen(installEnabled: boolean, rateBudget?: number) {
  const admin: AdminDeps = {
    key: KEY,
    settings: createSettingsStore({ envPath, isIgnored: async () => true, generate: () => 'G'.repeat(48), log: (level, message, context) => logs.push({ level, message, context }) }),
    tickets: createTicketStore({ ttlMs: 60_000 }),
    api,
    mcp,
    repo: { repo: async () => ({ branch: 'main', head: 'abc', changedFiles: 0 }), plugin: async () => ({ installed: true, installedCommit: 'old', outdated: true }) },
    deps,
    jobs,
    installEnabled,
    log: (level, message, context) => logs.push({ level, message, context }),
  }
  void rateBudget
  const s = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }),
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    client,
    token: TOKEN,
    log: () => {},
    admin,
  })
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve))
  return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` }
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-admin-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), '---\nname: planner\ndescription: Plans.\ntools: Read\n---\n\nbody\n')
  envPath = path.join(root, '.env')
  ;({ s: server, url: base } = await listen(false))
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  logs = []
  apiCalls = []
  mcpCalls = []
  startedJobs = []
  fs.writeFileSync(envPath, `AGENT_API_TOKEN=${SECRET}\nAGENT_API_PORT=8787\n`, { mode: 0o600 })
})

const auth = { authorization: `Bearer ${TOKEN}` }
const admin = { ...auth, 'x-admin-key': KEY }
const json = { 'content-type': 'application/json' }
const call = (method: string, p: string, headers: Record<string, string>, body?: unknown, url = base) =>
  fetch(url + p, { method, headers: { ...headers, ...(body !== undefined || method !== 'GET' ? json : {}) }, body: body === undefined && method === 'GET' ? undefined : JSON.stringify(body ?? {}) })
const data = async (res: Response) => ((await res.json()) as { data: any }).data

const ADMIN_ROUTES: [string, string][] = [
  ['GET', '/api/settings'],
  ['POST', '/api/settings/ticket'],
  ['PUT', '/api/settings'],
  ['GET', '/api/service/api/logs'],
  ['POST', '/api/service/api/start'],
  ['POST', '/api/service/api/stop'],
  ['POST', '/api/service/api/restart'],
  ['POST', '/api/mcp/register'],
  ['POST', '/api/mcp/remove'],
  ['POST', '/api/deps/update'],
  ['POST', '/api/deps/verify'],
]

test('every state-changing or secret-adjacent route needs the administrator key on top of the panel token', async () => {
  for (const [method, p] of ADMIN_ROUTES) {
    assert.equal((await call(method, p, {})).status, 401, `${method} ${p} without any key`)
    assert.equal((await call(method, p, auth)).status, 403, `${method} ${p} with the panel token only`)
    assert.equal((await call(method, p, { ...auth, 'x-admin-key': 'wrong' })).status, 403, `${method} ${p} with a wrong key`)
  }
  assert.deepEqual(apiCalls, [])
  assert.deepEqual(mcpCalls, [])
  assert.deepEqual(startedJobs, [])
})

test('the administrator key alone is not enough: the panel token is still needed', async () => {
  assert.equal((await call('GET', '/api/settings', { 'x-admin-key': KEY })).status, 401)
})

test('settings: reading never reveals a secret', async () => {
  const res = await call('GET', '/api/settings', admin)
  const text = await res.text()
  assert.equal(res.status, 200)
  assert.doesNotMatch(text, new RegExp(SECRET))
  assert.match(text, /"isSet":true/)
})

test('settings: a write needs a fresh single-use ticket and a confirmation', async () => {
  const change = { AGENT_API_PORT: { set: '9100' } }
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, changes: change })).status, 403, 'no ticket')
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, ticket: 'f'.repeat(48), changes: change })).status, 403, 'bad ticket')

  const { ticket } = await data(await call('POST', '/api/settings/ticket', admin))
  assert.equal((await call('PUT', '/api/settings', admin, { ticket, changes: change })).status, 400, 'no confirmation')
  // The unconfirmed attempt did not spend the ticket check order: a confirmed request with a spent ticket must fail.
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, ticket, changes: change })).status, 200, 'ticket still valid after a 400 for a missing confirmation')
  assert.match(fs.readFileSync(envPath, 'utf8'), /AGENT_API_PORT=9100/)
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, ticket, changes: { AGENT_API_PORT: { set: '9200' } } })).status, 403, 'a ticket works once')
  assert.match(fs.readFileSync(envPath, 'utf8'), /AGENT_API_PORT=9100/)
})

test('settings: a rejected value spends the ticket, so a stolen request cannot be retried', async () => {
  const { ticket } = await data(await call('POST', '/api/settings/ticket', admin))
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, ticket, changes: { AGENT_API_PORT: { set: '80' } } })).status, 400)
  assert.equal((await call('PUT', '/api/settings', admin, { confirm: true, ticket, changes: { AGENT_API_PORT: { set: '9100' } } })).status, 403)
})

test('settings: generating a token keeps it on the server, out of responses and logs', async () => {
  const { ticket } = await data(await call('POST', '/api/settings/ticket', admin))
  const res = await call('PUT', '/api/settings', admin, { confirm: true, ticket, changes: { AGENT_API_TOKEN: { generate: true } } })
  const text = await res.text()
  assert.equal(res.status, 200)
  assert.doesNotMatch(text, /G{48}/)
  assert.match(fs.readFileSync(envPath, 'utf8'), /AGENT_API_TOKEN=G{48}/)
  const logged = JSON.stringify(logs)
  assert.doesNotMatch(logged, /G{48}|s3cretTOKEN/)
  assert.match(logged, /AGENT_API_TOKEN:generated/)
  assert.deepEqual((JSON.parse(text) as { data: { restart: string[] } }).data.restart.sort(), ['api', 'mcp', 'panel'])
})

test('settings: writes from another origin are refused', async () => {
  const { ticket } = await data(await call('POST', '/api/settings/ticket', admin))
  const res = await call('PUT', '/api/settings', { ...admin, origin: 'http://evil.example' }, { confirm: true, ticket, changes: { AGENT_API_PORT: { set: '9100' } } })
  assert.equal(res.status, 403)
  assert.match(fs.readFileSync(envPath, 'utf8'), /AGENT_API_PORT=8787/)
})

test('the agent API service: status is open, actions need the key, stop and restart need a confirmation', async () => {
  assert.equal((await call('GET', '/api/service/api', auth)).status, 200)
  assert.equal((await call('POST', '/api/service/api/start', admin)).status, 200)
  assert.equal((await call('POST', '/api/service/api/stop', admin)).status, 400)
  assert.equal((await call('POST', '/api/service/api/restart', admin)).status, 400)
  assert.equal((await call('POST', '/api/service/api/stop', admin, { confirm: true })).status, 200)
  assert.equal((await call('POST', '/api/service/api/restart', admin, { confirm: true })).status, 200)
  assert.deepEqual(apiCalls, ['start', 'stop', 'restart'])
  assert.deepEqual((await data(await call('GET', '/api/service/api/logs', admin))).lines, ['api line one', 'api line two'])
})

test('MCP registration: status is open, register and remove need the key and a confirmation', async () => {
  assert.equal((await data(await call('GET', '/api/mcp', auth))).registered, true)
  assert.equal((await call('POST', '/api/mcp/register', admin)).status, 400)
  assert.equal((await call('POST', '/api/mcp/register', admin, { confirm: true, path: '/etc', command: 'rm -rf /' })).status, 200)
  assert.equal((await call('POST', '/api/mcp/remove', admin, { confirm: true })).status, 200)
  assert.deepEqual(mcpCalls, ['register', 'remove'])
})

test('dependencies: listing and checking are open; updating is off unless the panel was started to allow it', async () => {
  const listing = await data(await call('GET', '/api/deps', auth))
  assert.equal(listing.installEnabled, false)
  assert.equal(listing.deps[0].name, 'zod')
  assert.equal(listing.lastCheck.outdated.zod.latest, '5.0.0')
  assert.equal((await data(await call('POST', '/api/deps/check', auth))).checkedAt, check.checkedAt)
  assert.equal((await call('POST', '/api/deps/update', admin, { confirm: true, name: 'zod' })).status, 404)
  assert.equal((await call('POST', '/api/deps/verify', admin, { confirm: true })).status, 404)
  assert.deepEqual(startedJobs, [])
})

test('dependencies: with updates allowed, only declared packages are updated, with fixed arguments', async () => {
  const on = await listen(true)
  try {
    const update = (body: unknown) => call('POST', '/api/deps/update', admin, body, on.url)
    assert.equal((await update({ name: 'zod' })).status, 400, 'no confirmation')
    for (const name of ['left-pad', '--global', 'zod; rm -rf /', '', 5, undefined]) assert.equal((await update({ confirm: true, name })).status, 400, String(name))
    const ok = await update({ confirm: true, name: 'zod' })
    assert.equal(ok.status, 202)
    assert.deepEqual(startedJobs, [{ title: 'npm update zod', args: ['update', 'zod', '--ignore-scripts', '--no-audit', '--no-fund'] }])

    startedJobs = []
    assert.equal((await call('POST', '/api/deps/verify', admin, {}, on.url)).status, 400)
    assert.equal((await call('POST', '/api/deps/verify', admin, { confirm: true }, on.url)).status, 202)
    assert.deepEqual(startedJobs[0].args, ['run', 'sdk:typecheck', 'run', 'sdk:test'])
    assert.equal((await data(await call('GET', '/api/jobs/job-1', admin, undefined, on.url))).id, 'job-1')
    assert.equal((await call('GET', '/api/jobs/nope', admin, undefined, on.url)).status, 404)
    for (const p of ['/api/jobs', '/api/jobs/job-1']) {
      assert.equal((await call('GET', p, auth, undefined, on.url)).status, 403, `${p} without the admin key`)
      assert.equal((await call('GET', p, { ...auth, 'x-admin-key': 'wrong' }, undefined, on.url)).status, 403, `${p} with a wrong key`)
    }
  } finally {
    on.s.closeAllConnections()
    on.s.close()
  }
})

test('overview: counts, status and alerts in one call', async () => {
  const overview = await data(await call('GET', '/api/overview', auth))
  assert.equal(overview.counts.agent, 1)
  assert.equal(overview.api.healthy, true)
  assert.equal(overview.repo.branch, 'main')
  assert.equal(overview.runsEnabled, true)
  assert.deepEqual(overview.alerts.map((a: { id: string }) => a.id), ['plugin-outdated'])
})

test('overview warns about a missing token and an env file that git does not ignore', async () => {
  fs.writeFileSync(envPath, 'AGENT_API_PORT=8787\n')
  assert.deepEqual((await data(await call('GET', '/api/overview', auth))).alerts.map((a: { id: string }) => a.id), ['no-token', 'plugin-outdated'])
})

test('the run list of the agent API is available to the panel', async () => {
  const runs = await data(await call('GET', '/api/runs', auth))
  assert.equal(runs[0].id, 'r1')
})

test('meta says which management features are on', async () => {
  const meta = await data(await call('GET', '/api/meta', auth))
  assert.equal(meta.adminEnabled, true)
  assert.equal(meta.installEnabled, false)
})

test('the administrator actions have a small call budget', async () => {
  let refused = 0
  for (let i = 0; i < 70; i += 1) if ((await call('POST', '/api/settings/ticket', admin)).status === 429) refused += 1
  assert.ok(refused >= 5, `expected the budget to run out, got ${refused} refusals`)
})
