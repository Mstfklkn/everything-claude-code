import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createLogger } from '../src/lib/logger.ts'
import { detailFor } from '../src/manage/logs/routes.ts'
import { ADMIN, keys, startConsole, TOKEN, type Fixture } from './helpers/console-fixture.ts'
import { byId, closePages, openPage, ready, type as typeInto, until } from './helpers/page.ts'

interface Entry { level: string; message: string; context: Record<string, unknown> }
const entries: Entry[] = []
let fixture: Fixture
let logDir = ''

before(async () => {
  logDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'log-events-')), 'logs')
  const toFile = createLogger({ source: 'panel', dir: logDir, level: 'debug', stderr: false })
  fixture = await startConsole({ log: (level, message, context) => {
    entries.push({ level, message, context: { ...context } })
    toFile(level as 'info', message, context)
  } })
})
after(() => {
  closePages()
  fixture.close()
  fs.rmSync(path.dirname(logDir), { recursive: true, force: true })
})

const post = (p: string, body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  fetch(fixture.base + p, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const last = (message: string) => [...entries].reverse().find((e) => e.message === message)

test('terminal events are logged with the terminal channel and a short detail', async () => {
  const res = await post('/api/log', { event: 'command', detail: 'run planner write me a very long secret task text' })
  assert.equal(res.status, 200)
  const entry = last('terminal command') as Entry
  assert.deepEqual([entry.level, entry.context.channel, entry.context.detail], ['info', 'terminal', 'run planner'])
})

test('the log route needs the token, knows only the listed events and cleans secrets', async () => {
  assert.equal((await post('/api/log', { event: 'command' }, {})).status, 401)
  assert.equal((await post('/api/log', { event: 'made-up' })).status, 400)
  assert.equal((await post('/api/log', {})).status, 400)
  assert.equal((await post('/api/log', { event: 'constructor' })).status, 400)
  await post('/api/log', { event: 'error', detail: `x ${'ab'.repeat(30)}` })
  const onDisk = fs.readFileSync(path.join(logDir, fs.readdirSync(logDir)[0]), 'utf8')
  assert.doesNotMatch(onDisk, /abababab/)
  assert.equal((last('terminal error') as Entry).level, 'warn')
})

test('detailFor keeps two words of a command, and cuts other details to 200 characters', () => {
  assert.equal(detailFor('command', '  run   planner   do it  '), 'run planner')
  assert.equal(detailFor('command', 'help'), 'help')
  assert.equal(detailFor('error', 'x'.repeat(500)).length, 200)
  assert.equal(detailFor('command', 42), '')
})

test('sign-in attempts are logged without the name or the password, and failures are warnings', async () => {
  await post('/api/login', { username: 'user', password: 'hunter2-wrong' }, {})
  await post('/api/login', { username: 'superuser', password: 'superuser' }, {})
  const failed = last('login failed') as Entry
  const ok = last('login succeeded') as Entry
  assert.deepEqual([failed.level, failed.context.channel], ['warn', 'auth'])
  assert.equal(ok.context.role, 'superuser')
  assert.doesNotMatch(JSON.stringify(entries), /hunter2/)
})

test('requests are logged by outcome: a refused one as a warning, a read as debug', async () => {
  await fetch(fixture.base + '/api/items', { headers: { authorization: 'Bearer wrong' } })
  await fetch(fixture.base + '/api/items', { headers: { authorization: `Bearer ${TOKEN}` } })
  const requests = entries.filter((e) => e.message === 'request' && e.context.path === '/api/items')
  assert.ok(requests.some((e) => e.level === 'warn' && e.context.status === 401))
  assert.ok(requests.some((e) => e.level === 'debug' && e.context.status === 200))
})

test('after a whole session the log files hold no password, token or administrator key', async () => {
  await post('/api/login', { username: 'user', password: 'user' }, {})
  await post('/api/log', { event: 'command', detail: `run planner ${TOKEN}` })
  await fetch(fixture.base + '/api/settings', { headers: { authorization: `Bearer ${TOKEN}`, 'x-admin-key': ADMIN } })
  const text = fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('\n')
  assert.ok(text.length > 100)
  for (const secret of [TOKEN, ADMIN, '"password"', 'hunter2']) assert.equal(text.includes(secret), false, secret)
})

test('typing a command in the drawer reaches the server log with the command only', async () => {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  ;(dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  typeInto(dom, byId(dom, 'dock-input') as HTMLInputElement, 'run planner my private task text')
  byId(dom, 'dock-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
  await until(() => entries.some((e) => e.message === 'terminal command' && e.context.detail === 'run planner'), 'command event')
  assert.doesNotMatch(JSON.stringify(entries), /private task text/)
  typeInto(dom, byId(dom, 'dock-input') as HTMLInputElement, 'rm -rf x')
  byId(dom, 'dock-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
  await until(() => entries.some((e) => e.message === 'terminal command' && e.context.detail === 'rm (hatalı)'), 'refused command event')
})
