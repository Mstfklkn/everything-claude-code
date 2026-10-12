import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { fillTemplate, parseDefinition, valueAt } from '../src/connectors/definition.ts'
import { EgressError, type EgressRequest, type Requester } from '../src/connectors/egress.ts'
import { createConnectorService } from '../src/connectors/service.ts'

const REPO = path.resolve(import.meta.dirname, '../..')
const KEY = 'pplx-SECRET-KEY-0123456789'
const PERPLEXITY = JSON.parse(fs.readFileSync(path.join(REPO, 'connectors/perplexity.json'), 'utf8')) as Record<string, unknown>

const answer = (status: number, body: unknown): Requester => async () => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) })
const PERPLEXITY_ANSWER = { output: [{ type: 'search_results', results: [{ id: 1, url: 'https://example.com/a', title: 't' }, { id: 2, url: 'http://insecure.example/b' }, { id: 3, url: 'javascript:alert(1)' }, { id: 4, url: 'https://example.com/c d' }, { id: 5 }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Answer text', annotations: [] }] }], status: 'completed' }

function setup(options: { requester?: Requester; definitions?: Record<string, unknown>; env?: Record<string, string>; enabled?: boolean; now?: () => number } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'connectors-'))
  const dir = path.join(root, 'connectors')
  fs.mkdirSync(dir)
  for (const [file, definition] of Object.entries(options.definitions ?? { 'perplexity.json': PERPLEXITY })) fs.writeFileSync(path.join(dir, file), typeof definition === 'string' ? definition : JSON.stringify(definition))
  const requests: EgressRequest[] = []
  const logs: unknown[][] = []
  const requester: Requester = async (request) => {
    requests.push(request)
    return (options.requester ?? answer(200, PERPLEXITY_ANSWER))(request)
  }
  const service = createConnectorService({ dir, stateFile: path.join(root, 'connector-settings.json'), env: () => options.env ?? { PERPLEXITY_API_KEY: KEY }, requester, now: options.now, log: (...args) => logs.push(args) })
  if (options.enabled !== false) service.setEnabled('perplexity', true)
  return { service, requests, logs, root, dir }
}

test('the bundled Perplexity definition is valid', () => {
  assert.equal(parseDefinition(PERPLEXITY).ok, true)
})

test('a definition with an unsafe or inconsistent part is refused', () => {
  const bad = (change: Record<string, unknown>) => parseDefinition({ ...PERPLEXITY, ...change })
  for (const change of [
    { host: 'localhost' }, { host: '10.0.0.1' }, { host: 'api.perplexity.ai:8080' }, { host: 'http://api.perplexity.ai' },
    { keyEnv: 'HOME' }, { keyEnv: 'PERPLEXITY_TOKEN' }, { path: '/a/../b' }, { path: 'no-slash' }, { method: 'DELETE' },
    { headers: { authorization: 'Bearer x' } }, { headers: { host: 'evil' } }, { extra: 1 },
    { response: { text: '__proto__.x' } }, { response: { text: 'a..b' } }, { response: { text: 'choices.0', citations: 'constructor.name' } }, { response: { text: 'output.type=__proto__.x' } }, { response: { text: 'output.=message.x' } }, { response: { text: 'output.type=.x' } },
    { input: {} }, { input: { query: { maxLength: 99999 } } },
    { request: { body: { preset: 'fast', input: '{{missing}}' } } },
    { request: { query: { q: '{{query}}' } } },
    { request: { body: { preset: 'fast' } } },
    { limits: { perMinute: 1000 } },
  ]) assert.equal(bad(change).ok, false, JSON.stringify(change))
})

test('placeholders are filled once, as plain text, and a value cannot add another placeholder or break the JSON', () => {
  const filled = fillTemplate({ messages: [{ role: 'user', content: 'ask: {{query}}' }], n: 1 }, { query: '{{other}} "}\n' })
  assert.deepEqual(filled, { messages: [{ role: 'user', content: 'ask: {{other}} "}\n' }], n: 1 })
})

test('values are read from a path through own properties only', () => {
  const data = { a: [{ b: 'x' }], c: 'y' }
  assert.equal(valueAt(data, 'a.0.b'), 'x')
  assert.equal(valueAt(data, 'a.1.b'), undefined)
  assert.equal(valueAt(data, 'toString'), undefined)
  assert.equal(valueAt(data, 'a.length'), undefined)
})

test('an array item can be picked by what it says about itself, so a changing order does not matter', () => {
  const data = { output: [{ type: 'search_results', results: [{ url: 'u' }] }, { type: 'message', content: [{ type: 'reasoning' }, { type: 'output_text', text: 'hello' }] }] }
  assert.equal(valueAt(data, 'output.type=message.content.type=output_text.text'), 'hello')
  assert.deepEqual(valueAt(data, 'output.type=search_results.results'), [{ url: 'u' }])
  assert.equal(valueAt(data, 'output.type=nothing.x'), undefined)
  assert.equal(valueAt(data, 'output.type=message.content.type=output_text.text.type=x'), undefined)
  assert.equal(valueAt({ a: [{ k: 1 }] }, 'a.k=1'), undefined, 'only text values are compared')
  assert.equal(valueAt({ a: { type: 'x' } }, 'a.type=x'), undefined, 'only arrays are searched')
})

test('a call sends one request to the one host with the key in the header, and returns text and https citations only', async () => {
  const { service, requests } = setup()
  const result = await service.call('perplexity', { query: 'what is new' })
  assert.deepEqual(result, { text: 'Answer text', citations: ['https://example.com/a'] })
  assert.equal(requests.length, 1)
  const [request] = requests
  assert.equal(request.host, 'api.perplexity.ai')
  assert.equal(request.method, 'POST')
  assert.equal(request.path, '/v1/agent')
  assert.equal(request.headers.authorization, `Bearer ${KEY}`)
  assert.deepEqual(JSON.parse(request.body ?? ''), { preset: 'fast', input: 'what is new' })
  assert.equal(request.maxBytes, 1_000_000)
})

test('a connector is off until it is turned on, and the choice survives a new service', async () => {
  const { service, requests, root, dir } = setup({ enabled: false })
  await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 403 })
  assert.equal(requests.length, 0)
  service.setEnabled('perplexity', true)
  assert.equal(fs.statSync(path.join(root, 'connector-settings.json')).mode & 0o777, 0o600)
  const again = createConnectorService({ dir, stateFile: path.join(root, 'connector-settings.json'), env: () => ({}), requester: answer(200, {}) })
  assert.equal(again.list()[0].enabled, true)
  service.setEnabled('perplexity', false)
  await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 403 })
  assert.throws(() => service.setEnabled('nope', true), { statusCode: 404 })
})

test('without a key nothing is sent, and the message names the variable but not a value', async () => {
  const { service, requests } = setup({ env: {} })
  await assert.rejects(service.call('perplexity', { query: 'x' }), (error: { statusCode: number; message: string }) => error.statusCode === 503 && /PERPLEXITY_API_KEY/.test(error.message))
  assert.equal(requests.length, 0)
  assert.equal(service.list()[0].keySet, false)
})

test('input is checked: unknown fields, wrong types, empty, too long and missing', async () => {
  const { service, requests } = setup()
  for (const input of [undefined, null, 'text', [], {}, { query: '' }, { query: '   ' }, { query: 5 }, { query: 'x'.repeat(2001) }, { query: 'x', extra: 'y' }, { query: 'x', __proto__: 'y', constructor: 'z' }]) {
    await assert.rejects(service.call('perplexity', input), { statusCode: 400 }, JSON.stringify(input))
  }
  assert.equal(requests.length, 0)
})

test('control characters are removed from the question before it leaves', async () => {
  const { service, requests } = setup()
  await service.call('perplexity', { query: 'a\u001b[31mb\u0000c' })
  assert.match(JSON.parse(requests[0].body ?? '').input, /^a\[31mbc$/)
})

test('calls are limited per minute and per day, a failing service counts too, and the window moves on', async () => {
  let clock = 1_000_000
  const { service, requests } = setup({ now: () => clock, requester: answer(500, 'oops') })
  for (let i = 0; i < 5; i += 1) await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 502 })
  await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 429 })
  assert.equal(requests.length, 5)
  assert.deepEqual(service.list()[0].usage, { lastMinute: 5, lastDay: 5 })
  clock += 61_000
  await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 502 })
  assert.equal(requests.length, 6)
})

test('the daily limit holds even when the minute limit would allow more', async () => {
  let clock = 1_000_000
  const definition = { ...PERPLEXITY, limits: { perMinute: 60, perDay: 3 } }
  const { service } = setup({ now: () => clock, definitions: { 'perplexity.json': definition } })
  for (let i = 0; i < 3; i += 1) await service.call('perplexity', { query: 'x' })
  await assert.rejects(service.call('perplexity', { query: 'x' }), { statusCode: 429 })
  clock += 25 * 3_600_000
  await service.call('perplexity', { query: 'x' })
})

test('a bad answer is a plain error that does not repeat what the service said', async () => {
  for (const [requester, status] of [[answer(401, `{"error":"bad key ${KEY}"}`), 502], [answer(200, 'not json'), 502], [answer(200, { output: [] }), 502], [answer(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: 7 }] }] }), 502]] as const) {
    const { service } = setup({ requester })
    await assert.rejects(service.call('perplexity', { query: 'x' }), (error: { statusCode: number; message: string }) => error.statusCode === status && !error.message.includes(KEY))
  }
})

test('network failures become 503 with fixed text', async () => {
  for (const kind of ['timeout', 'too-large', 'refused', 'failed'] as const) {
    const { service } = setup({ requester: async () => { throw new EgressError(kind, `secret detail ${KEY}`) } })
    await assert.rejects(service.call('perplexity', { query: 'x' }), (error: { statusCode: number; message: string }) => error.statusCode === 503 && !error.message.includes(KEY) && !error.message.includes('secret detail'))
  }
})

test('the answer text is cut at a safe length and invisible characters are removed', async () => {
  const { service } = setup({ requester: answer(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: `hi​\u{E0041}${'x'.repeat(50_000)}` }] }] }) })
  const { text } = await service.call('perplexity', { query: 'x' })
  assert.equal(text.length, 20_000)
  assert.doesNotMatch(text, /[​\u{E0041}]/u)
})

test('neither the key nor the question reaches the log', async () => {
  const { service, logs } = setup()
  await service.call('perplexity', { query: 'my private question 42' })
  const written = JSON.stringify(logs)
  assert.doesNotMatch(written, new RegExp(KEY))
  assert.doesNotMatch(written, /my private question/)
  assert.match(written, /connector called/)
})

test('a broken, misnamed or duplicate definition is left out and reported, the good one still works', async () => {
  const { service } = setup({ definitions: { 'perplexity.json': PERPLEXITY, 'broken.json': '{nope', 'wrong-name.json': { ...PERPLEXITY, name: 'other' }, 'bad-host.json': { ...PERPLEXITY, name: 'bad-host', host: 'localhost' } } })
  assert.deepEqual(service.list().map((entry) => entry.name), ['perplexity'])
  assert.deepEqual(service.problems().map((entry) => entry.file).sort(), ['bad-host.json', 'broken.json', 'wrong-name.json'])
})

test('a GET connector puts the encoded input in the query', async () => {
  const get = { name: 'search', description: 'd', host: 'api.example.com', method: 'GET', path: '/search', keyEnv: 'EXAMPLE_API_KEY', auth: { header: 'x-api-key', scheme: 'none' }, headers: { 'x-version': '1' }, input: { q: { maxLength: 100 } }, request: { query: { q: '{{q}}', n: '3' } }, response: { text: 'result' } }
  const { service, requests } = setup({ definitions: { 'search.json': get }, env: { EXAMPLE_API_KEY: 'k' }, requester: answer(200, { result: 'ok' }), enabled: false })
  service.setEnabled('search', true)
  assert.equal((await service.call('search', { q: 'a b&c=d' })).text, 'ok')
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].path, '/search?q=a+b%26c%3Dd&n=3')
  assert.equal(requests[0].headers['x-api-key'], 'k')
  assert.equal(requests[0].headers['x-version'], '1')
  assert.equal(requests[0].body, undefined)
})

test('an unknown connector is 404', async () => {
  await assert.rejects(setup().service.call('nope', {}), { statusCode: 404 })
})

test('a definition can be checked without saving it, and says what is wrong', () => {
  const { service, dir } = setup()
  assert.deepEqual(service.validate({ ...PERPLEXITY, name: 'fresh' }), { ok: true, name: 'fresh', host: 'api.perplexity.ai', keyEnv: 'PERPLEXITY_API_KEY' })
  assert.equal(service.validate({ ...PERPLEXITY, name: 'fresh', host: 'localhost' }).ok, false)
  assert.match(String((service.validate({ ...PERPLEXITY, name: 'fresh', host: 'localhost' }) as { problem: string }).problem), /host/)
  assert.equal(service.validate('text').ok, false)
  assert.equal(service.validate({ ...PERPLEXITY }).ok, false, 'the name perplexity is taken')
  assert.equal(service.validate({ ...PERPLEXITY, name: 'twin', host: 'other.example.com' }).ok, false, 'same key, other host')
  assert.deepEqual(fs.readdirSync(dir), ['perplexity.json'], 'nothing was written')
})

test('a new definition is saved as its own file, switched off, and listed with its key among the settings', () => {
  const { service, dir } = setup()
  const added = service.add({ ...PERPLEXITY, name: 'second', keyEnv: 'SECOND_API_KEY', host: 'api.second.example.com' })
  assert.equal(added.enabled, false)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['perplexity.json', 'second.json'])
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'second.json'), 'utf8')).host, 'api.second.example.com')
  assert.deepEqual(service.list().map((entry) => entry.name), ['perplexity', 'second'])
  assert.throws(() => service.add({ ...PERPLEXITY, name: 'second', keyEnv: 'SECOND_API_KEY', host: 'api.second.example.com' }), { statusCode: 409 })
  assert.throws(() => service.add({ ...PERPLEXITY, name: 'bad name' }), { statusCode: 400 })
  assert.throws(() => service.add({ ...PERPLEXITY, name: 'third', host: 'localhost' }), { statusCode: 400 })
})

test('at most twenty definitions', () => {
  const { service } = setup()
  for (let i = 0; i < 19; i += 1) service.add({ ...PERPLEXITY, name: `svc-${i}`, keyEnv: `SVC_${i}_API_KEY`, host: `api.svc${i}.example.com` })
  assert.throws(() => service.add({ ...PERPLEXITY, name: 'one-too-many', keyEnv: 'MANY_API_KEY', host: 'api.many.example.com' }), { statusCode: 400 })
})

test('removing a definition deletes its file and switches it off, and refuses unknown names and links', async () => {
  const { service, dir, requests } = setup()
  service.add({ ...PERPLEXITY, name: 'gone', keyEnv: 'GONE_API_KEY', host: 'api.gone.example.com' })
  service.setEnabled('gone', true)
  service.remove('gone')
  assert.deepEqual(fs.readdirSync(dir), ['perplexity.json'])
  assert.deepEqual(service.list().map((entry) => entry.name), ['perplexity'])
  await assert.rejects(service.call('gone', { query: 'x' }), { statusCode: 404 })
  assert.throws(() => service.remove('gone'), { statusCode: 404 })
  assert.equal(requests.length, 0)
  const real = path.join(dir, '..', 'outside.json')
  fs.writeFileSync(real, JSON.stringify({ ...PERPLEXITY, name: 'linked', keyEnv: 'LINKED_API_KEY', host: 'api.linked.example.com' }))
  fs.symlinkSync(real, path.join(dir, 'linked.json'))
  assert.throws(() => service.remove('linked'), { statusCode: 404 })
  assert.ok(fs.existsSync(real), 'the file behind a link is never touched')
})
