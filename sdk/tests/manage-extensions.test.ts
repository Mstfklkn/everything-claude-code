import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { ADMIN, startConsole, TOKEN, type Fixture } from './helpers/console-fixture.ts'

let plain: Fixture
let synced: Fixture
let running: Fixture
before(async () => {
  plain = await startConsole()
  synced = await startConsole({ modelsSync: true })
  running = await startConsole({ runningConnectors: [{ name: 'perplexity', description: 'd', host: 'api.perplexity.ai', enabled: true, keySet: true, fields: [], usage: { lastMinute: 1, lastDay: 7 } } as never] })
})
after(() => [plain, synced, running].forEach((f) => f.close()))

const auth = { authorization: `Bearer ${TOKEN}` }
const admin = { ...auth, 'x-admin-key': ADMIN }
const get = (f: Fixture, p: string, headers: Record<string, string> = auth) => fetch(f.base + p, { headers })
const post = (f: Fixture, p: string, body: unknown, headers: Record<string, string> = admin) => fetch(f.base + p, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const data = async (res: Response) => (await res.json()).data

test('anyone signed in can read the catalog, only the administrator can change it, and only after confirming', async () => {
  const listed = await data(await get(plain, '/api/models'))
  assert.deepEqual(listed.models.map((m: { id: string }) => m.id), ['sonnet', 'opus', 'haiku', 'fable'])
  assert.equal(listed.syncEnabled, false)
  assert.equal((await get(plain, '/api/models', {})).status, 401)
  assert.equal((await post(plain, '/api/models', { id: 'claude-x-1', confirm: true }, auth)).status, 403)
  assert.equal((await post(plain, '/api/models', { id: 'claude-x-1' })).status, 400)
  assert.equal((await post(plain, '/api/models', { id: 'gpt-5', confirm: true })).status, 400)
  const added = await post(plain, '/api/models', { id: 'claude-x-1', label: 'X One', note: 'test', confirm: true })
  assert.equal(added.status, 201)
  assert.ok((await data(await get(plain, '/api/models'))).models.some((m: { id: string }) => m.id === 'claude-x-1'))
  assert.equal((await post(plain, '/api/models', { id: 'claude-x-1', confirm: true })).status, 409)
  assert.equal((await post(plain, '/api/models/remove', { id: 'opus', confirm: true })).status, 400)
  assert.equal((await post(plain, '/api/models/remove', { id: 'claude-x-1' })).status, 400)
  assert.equal((await post(plain, '/api/models/remove', { id: 'claude-x-1', confirm: true })).status, 200)
  assert.equal((await post(plain, '/api/models/remove', { id: 'claude-x-1', confirm: true })).status, 404)
})

test('the model list is asked from Anthropic only with the flag, needs the administrator and a confirmation, and only suggests', async () => {
  assert.equal((await post(plain, '/api/models/sync', { confirm: true })).status, 404)
  assert.equal((await post(synced, '/api/models/sync', { confirm: true }, auth)).status, 403)
  assert.equal((await post(synced, '/api/models/sync', {})).status, 400)
  assert.deepEqual(synced.syncRequests, [])
  const answer = await data(await post(synced, '/api/models/sync', { confirm: true }))
  assert.deepEqual(answer.suggestions, [{ id: 'claude-new-9', label: 'New Nine' }])
  assert.deepEqual(synced.syncRequests, ['api.anthropic.com/v1/models?limit=100'])
  assert.ok(!(await data(await get(synced, '/api/models'))).models.some((m: { id: string }) => m.id === 'claude-new-9'), 'nothing was added')
  assert.equal((await data(await get(synced, '/api/models'))).syncEnabled, true)
  assert.equal((await post(synced, '/api/models/sync', { confirm: true })).status, 429, 'asked again at once')
})

test('connectors are listed without any key value, off by default', async () => {
  const body = await data(await get(plain, '/api/connectors'))
  assert.equal(body.connectors.length, 1)
  assert.deepEqual({ name: body.connectors[0].name, enabled: body.connectors[0].enabled, keyInFile: body.connectors[0].keyInFile, host: body.connectors[0].host }, { name: 'perplexity', enabled: false, keyInFile: false, host: 'api.perplexity.ai' })
  assert.equal(body.apiReachable, false)
  assert.equal(body.connectors[0].keyLoaded, undefined)
  assert.deepEqual(body.problems, [])
})

test('what the running API reports is merged in: key loaded and calls so far', async () => {
  const body = await data(await get(running, '/api/connectors'))
  assert.equal(body.apiReachable, true)
  assert.equal(body.connectors[0].keyLoaded, true)
  assert.deepEqual(body.connectors[0].usage, { lastMinute: 1, lastDay: 7 })
})

test('switching a connector on or off needs the administrator and a confirmation and is saved', async () => {
  assert.equal((await post(plain, '/api/connectors/perplexity/enabled', { enabled: true, confirm: true }, auth)).status, 403)
  assert.equal((await post(plain, '/api/connectors/perplexity/enabled', { enabled: true })).status, 400)
  assert.equal((await post(plain, '/api/connectors/perplexity/enabled', { enabled: 'yes', confirm: true })).status, 400)
  assert.equal((await post(plain, '/api/connectors/nope/enabled', { enabled: true, confirm: true })).status, 404)
  assert.equal((await post(plain, '/api/connectors/perplexity/enabled', { enabled: true, confirm: true })).status, 200)
  assert.equal((await data(await get(plain, '/api/connectors'))).connectors[0].enabled, true)
  assert.equal(JSON.parse(fs.readFileSync(path.join(plain.root, 'connector-settings.json'), 'utf8')).enabled[0].name, 'perplexity')
  assert.equal((await post(plain, '/api/connectors/perplexity/enabled', { enabled: false, confirm: true })).status, 200)
  assert.equal((await data(await get(plain, '/api/connectors'))).connectors[0].enabled, false)
})

test('the connector key can be saved from the settings, write-only, and never comes back', async () => {
  const settings = await data(await get(plain, '/api/settings', admin))
  const entry = settings.settings.find((s: { key: string }) => s.key === 'PERPLEXITY_API_KEY')
  assert.ok(entry, 'listed with the other settings')
  assert.equal(entry.secret, true)
  assert.equal(entry.isSet, false)
  const ticket = (await data(await post(plain, '/api/settings/ticket', {}))).ticket
  const saved = await fetch(plain.base + '/api/settings', { method: 'PUT', headers: { ...admin, 'content-type': 'application/json' }, body: JSON.stringify({ ticket, confirm: true, changes: { PERPLEXITY_API_KEY: { set: 'pplx-test-key-0123456789' } } }) })
  assert.equal(saved.status, 200)
  assert.match(fs.readFileSync(path.join(plain.root, '.env'), 'utf8'), /PERPLEXITY_API_KEY=pplx-test-key-0123456789/)
  const after = await get(plain, '/api/settings', admin)
  assert.doesNotMatch(await after.clone().text(), /pplx-test-key/)
  assert.equal((await data(await get(plain, '/api/connectors'))).connectors[0].keyInFile, true)
})

const SECOND = { name: 'second', description: 'A second search service.', host: 'api.second.example.com', method: 'POST', path: '/search', keyEnv: 'SECOND_API_KEY', input: { query: { maxLength: 500 } }, request: { body: { q: '{{query}}' } }, response: { text: 'answer' } }

test('a service can be checked by anyone signed in, added only by the administrator after a confirmation, and starts switched off', async () => {
  const f = await startConsole()
  try {
    const checked = await data(await post(f, '/api/connectors/validate', { definition: SECOND }, auth))
    assert.deepEqual(checked, { ok: true, name: 'second', host: 'api.second.example.com', keyEnv: 'SECOND_API_KEY' })
    assert.equal((await data(await post(f, '/api/connectors/validate', { definition: { ...SECOND, host: 'localhost' } }, auth))).ok, false)
    assert.equal(fs.existsSync(path.join(f.root, 'connectors/second.json')), false, 'checking saves nothing')
    assert.equal((await post(f, '/api/connectors', { definition: SECOND, confirm: true }, auth)).status, 403)
    assert.equal((await post(f, '/api/connectors', { definition: SECOND })).status, 400)
    assert.equal((await post(f, '/api/connectors', { definition: { ...SECOND, host: '10.0.0.1' }, confirm: true })).status, 400)
    assert.equal((await post(f, '/api/connectors', { definition: SECOND, confirm: true })).status, 201)
    assert.equal((await post(f, '/api/connectors', { definition: SECOND, confirm: true })).status, 409)
    const listed = (await data(await get(f, '/api/connectors'))).connectors
    assert.deepEqual(listed.map((c: { name: string; enabled: boolean }) => [c.name, c.enabled]), [['perplexity', false], ['second', false]])
    const settings = (await data(await get(f, '/api/settings', admin))).settings
    assert.ok(settings.some((s: { key: string; secret: boolean }) => s.key === 'SECOND_API_KEY' && s.secret), 'its key is an editable, write-only setting')
  } finally {
    f.close()
  }
})

test('a service can be removed by the administrator after a confirmation', async () => {
  const f = await startConsole()
  try {
    await post(f, '/api/connectors', { definition: SECOND, confirm: true })
    assert.equal((await post(f, '/api/connectors/remove', { name: 'second', confirm: true }, auth)).status, 403)
    assert.equal((await post(f, '/api/connectors/remove', { name: 'second' })).status, 400)
    assert.equal((await post(f, '/api/connectors/remove', { name: 'second', confirm: true })).status, 200)
    assert.equal(fs.existsSync(path.join(f.root, 'connectors/second.json')), false)
    assert.equal((await post(f, '/api/connectors/remove', { name: 'second', confirm: true })).status, 404)
    assert.equal((await post(f, '/api/connectors/remove', { name: 7, confirm: true })).status, 400)
  } finally {
    f.close()
  }
})
