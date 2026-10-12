import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { ADMIN, startConsole, TOKEN, type Fixture } from './helpers/console-fixture.ts'

let off: Fixture
let on: Fixture
before(async () => {
  off = await startConsole()
  on = await startConsole({ graphify: true })
})
after(() => [off, on].forEach((f) => f.close()))

const auth = { authorization: `Bearer ${TOKEN}` }
const admin = { ...auth, 'x-admin-key': ADMIN }
const get = (f: Fixture, p: string, headers: Record<string, string> = auth) => fetch(f.base + p, { headers })
const post = (f: Fixture, p: string, body: unknown, headers: Record<string, string> = admin) =>
  fetch(f.base + p, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const data = async (res: Response) => (await res.json()).data

test('reading needs the panel token but no administrator key', async () => {
  assert.equal((await get(off, '/api/graphify', {})).status, 401)
  const list = await data(await get(off, '/api/graphify'))
  assert.deepEqual(list.graphs.map((g: { id: string }) => g.id), ['out-demo'])
  assert.equal(list.writable, false)
  assert.equal(list.webAvailable, true)
  assert.equal((await data(await get(off, '/api/graphify/out-demo/summary'))).nodeCount, 3)
})

test('search, node, path, graph and report', async () => {
  assert.deepEqual((await data(await get(off, '/api/graphify/out-demo/search?q=beta'))).results.map((n: { id: string }) => n.id), ['b'])
  assert.equal((await data(await get(off, '/api/graphify/out-demo/node?id=b'))).degree, 2)
  assert.equal((await get(off, '/api/graphify/out-demo/node?id=zzz')).status, 404)
  assert.deepEqual((await data(await get(off, '/api/graphify/out-demo/path?from=a&to=c'))).nodes, ['a', 'b', 'c'])
  assert.equal((await get(off, '/api/graphify/out-demo/path?from=a')).status, 400)
  assert.equal((await data(await get(off, '/api/graphify/out-demo/graph?limit=2'))).truncated, true)
  assert.match((await data(await get(off, '/api/graphify/out-demo/report'))).text, /Demo raporu/)
  assert.equal((await get(off, '/api/graphify/out-nope/summary')).status, 404)
  assert.equal((await get(off, '/api/graphify/out-demo/search?q=' + 'x'.repeat(600))).status, 400)
})

test('the standalone site is served from its folder, but not its page or main.js', async () => {
  const js = await fetch(off.base + '/graphify-web/js/graph-web.js')
  assert.equal(js.status, 200)
  assert.match(js.headers.get('content-type') ?? '', /javascript/)
  assert.equal((await fetch(off.base + '/graphify-web/css/app.css')).status, 200)
  // Unknown paths answer 401 without the token, like everywhere else in the panel.
  assert.equal((await fetch(off.base + '/graphify-web/js/main.js')).status, 401)
  assert.equal((await get(off, '/graphify-web/js/main.js')).status, 404)
  assert.equal((await get(off, '/graphify-web/index.html')).status, 404)
})

test('generating is closed without the flag, and needs the administrator key and a confirmation', async () => {
  assert.equal((await post(off, '/api/graphify/generate', { source: 'src', name: 'x', confirm: true })).status, 404)
  assert.equal((await post(on, '/api/graphify/generate', { source: 'src', name: 'x', confirm: true }, auth)).status, 403)
  assert.equal((await post(on, '/api/graphify/generate', { source: 'src', name: 'x' })).status, 400)
  assert.equal(on.graphifyCommands.length, 0, 'nothing started yet')
})

test('a confirmed request starts one fixed command, shows its output only to the administrator, and can be cancelled', async () => {
  assert.equal((await post(on, '/api/graphify/generate', { source: '../etc', name: 'x', confirm: true })).status, 400)
  const started = await post(on, '/api/graphify/generate', { source: 'src/app', name: 'demo2', confirm: true })
  assert.equal(started.status, 202)
  assert.equal(on.graphifyCommands.length, 1)
  assert.equal(on.graphifyCommands[0][0], 'update')
  assert.equal((await post(on, '/api/graphify/generate', { source: 'src', name: 'other', confirm: true })).status, 409)
  assert.equal((await get(on, '/api/graphify/activity')).status, 403)
  assert.equal((await data(await get(on, '/api/graphify/activity', admin))).state, 'running')
  assert.equal((await post(on, '/api/graphify/cancel', { confirm: true })).status, 200)
})

test('cancel needs the flag and a running command, and limit must be a positive integer', async () => {
  assert.equal((await post(off, '/api/graphify/cancel', { confirm: true })).status, 404)
  const fresh = await startConsole({ graphify: true })
  try {
    assert.equal((await post(fresh, '/api/graphify/cancel', { confirm: true })).status, 409, 'nothing is running')
  } finally {
    fresh.close()
  }
  for (const bad of ['', 'abc', '0', '-3', '1.5']) assert.equal((await get(off, `/api/graphify/out-demo/graph?limit=${bad}`)).status, 400, bad)
  assert.equal((await get(off, '/api/graphify/out-demo/graph?limit=2')).status, 200)
})

test('the allowed folders are readable with the token and changeable only by the administrator with the flag and a confirmation', async () => {
  const list = await data(await get(off, '/api/graphify/folders'))
  assert.deepEqual(list.allowed, ['src'])
  assert.ok(Array.isArray(list.suggestions))
  assert.equal((await post(off, '/api/graphify/folders', { folders: ['src'], confirm: true })).status, 404, 'flag off')
  assert.equal((await post(on, '/api/graphify/folders', { folders: ['src'], confirm: true }, auth)).status, 403, 'no administrator key')
  assert.equal((await post(on, '/api/graphify/folders', { folders: ['src'] })).status, 400, 'no confirmation')
  assert.equal((await post(on, '/api/graphify/folders', { folders: ['../etc'], confirm: true })).status, 400, 'outside the repository')
  assert.deepEqual((await data(await get(on, '/api/graphify/folders'))).allowed, ['src'], 'refused requests changed nothing')
  const saved = await post(on, '/api/graphify/folders', { folders: ['src/app'], confirm: true })
  assert.equal(saved.status, 200)
  assert.deepEqual((await data(saved)).allowed, ['src/app'])
})

test('browsing folders needs the administrator key, lists only project folders and refuses paths outside', async () => {
  assert.equal((await get(off, '/api/graphify/browse', {})).status, 401, 'no token')
  assert.equal((await get(off, '/api/graphify/browse')).status, 403, 'no administrator key')
  const root = await data(await get(off, '/api/graphify/browse', admin))
  assert.equal(root.path, '')
  assert.equal(root.parent, null)
  const src = root.entries.find((e: { name: string }) => e.name === 'src')
  assert.deepEqual([src.path, src.allowed, src.hasChildren], ['src', true, true])
  const inner = await data(await get(off, '/api/graphify/browse?path=src', admin))
  assert.deepEqual(inner.entries.map((e: { path: string }) => e.path), ['src/app'])
  assert.equal(inner.entries[0].allowed, true, 'below an allowed folder')
  for (const bad of ['../etc', '/etc', '.git', 'node_modules', 'src/../..']) assert.equal((await get(off, `/api/graphify/browse?path=${encodeURIComponent(bad)}`, admin)).status, 400, bad)
  assert.equal((await get(off, '/api/graphify/browse?path=' + 'x'.repeat(600), admin)).status, 400)
})
