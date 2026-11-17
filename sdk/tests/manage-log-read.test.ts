import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { readLogs } from '../src/manage/logs/reader.ts'
import { ADMIN, startConsole, TOKEN, type Fixture } from './helpers/console-fixture.ts'

let dir = ''
let fixture: Fixture
let bare: Fixture

const line = (timestamp: string, level: string, message: string, extra: object = {}) => `${JSON.stringify({ timestamp, level, source: 'panel', message, ...extra })}\n`

before(async () => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'log-read-')), 'logs')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'panel-2026-06-10.jsonl'), line('2026-06-10T10:00:00Z', 'info', 'old start') + 'not json\n' + line('2026-06-10T10:01:00Z', 'warn', 'login failed', { channel: 'auth' }))
  fs.writeFileSync(path.join(dir, 'panel-2026-06-11.jsonl'), line('2026-06-11T09:00:00Z', 'info', 'new start') + line('2026-06-11T09:01:00Z', 'error', 'boom', { detail: 'Disk Full' }))
  fs.writeFileSync(path.join(dir, 'api-2026-06-11.jsonl'), line('2026-06-11T09:02:00Z', 'info', 'api up'))
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore me')
  fixture = await startConsole({ logDir: dir })
  bare = await startConsole()
})
after(() => {
  fixture.close()
  bare.close()
  fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})

const messages = (records: readonly { message: string }[]) => records.map((r) => r.message)
const admin = { authorization: `Bearer ${TOKEN}`, 'x-admin-key': ADMIN }
const get = (f: Fixture, query: string, headers: Record<string, string> = admin) => fetch(`${f.base}/api/logs${query}`, { headers })

test('records come newest first across files, bad lines and unrelated files are skipped', () => {
  assert.deepEqual(messages(readLogs(dir, {})), ['api up', 'boom', 'new start', 'login failed', 'old start'])
  const all = readLogs(dir, {})
  assert.equal(all.length, 5)
  assert.equal(all.some((r) => r.message === 'ignore me'), false)
  assert.deepEqual(messages(readLogs(dir, { source: 'panel' })), ['boom', 'new start', 'login failed', 'old start'])
})

test('level is a minimum, q searches the message and the context without case, limit cuts', () => {
  assert.deepEqual(messages(readLogs(dir, { level: 'warn' })), ['boom', 'login failed'])
  assert.deepEqual(messages(readLogs(dir, { q: 'disk full' })), ['boom'])
  assert.deepEqual(messages(readLogs(dir, { q: 'AUTH' })), ['login failed'])
  assert.equal(readLogs(dir, { limit: 2 }).length, 2)
  assert.deepEqual(readLogs('/nonexistent-folder', {}), [])
})

test('a link named like a log file is not followed', () => {
  const outside = path.join(path.dirname(dir), 'secret.jsonl')
  fs.writeFileSync(outside, line('2026-06-12T00:00:00Z', 'info', 'leaked'))
  fs.symlinkSync(outside, path.join(dir, 'cli-2026-06-12.jsonl'))
  assert.equal(messages(readLogs(dir, {})).includes('leaked'), false)
})

test('GET /api/logs needs the administrator key and answers with the records', async () => {
  assert.equal((await get(fixture, '', {})).status, 401)
  assert.equal((await get(fixture, '', { authorization: `Bearer ${TOKEN}` })).status, 403)
  const body = (await (await get(fixture, '?source=panel&level=warn')).json()).data
  assert.equal(body.enabled, true)
  assert.deepEqual(messages(body.records), ['boom', 'login failed'])
  assert.equal(body.records[0].context.detail, 'Disk Full')
})

test('bad query values are refused and a panel without a log folder says it is off', async () => {
  for (const query of ['?source=../etc', '?source=nope', '?level=loud', '?limit=0', '?limit=9999', '?limit=abc', `?q=${'x'.repeat(300)}`]) assert.equal((await get(fixture, query)).status, 400, query)
  const off = (await (await get(bare, '')).json()).data
  assert.deepEqual([off.enabled, off.records], [false, []])
})

test('a source with enough records does not read its older files, and the answer names the known sources', async () => {
  const folder = path.join(path.dirname(dir), 'big')
  fs.mkdirSync(folder, { recursive: true })
  for (let d = 1; d <= 3; d++) fs.writeFileSync(path.join(folder, `api-2026-06-0${d}.jsonl`), line(`2026-06-0${d}T09:00:00Z`, 'info', `day ${d}`, { source: 'api' }) + line(`2026-06-0${d}T09:01:00Z`, 'info', `day ${d} again`, { source: 'api' }))
  assert.deepEqual(messages(readLogs(folder, { limit: 2 })), ['day 3 again', 'day 3'])
  const body = (await (await get(fixture, '')).json()).data
  assert.deepEqual(body.sources, ['api', 'panel', 'team', 'mcp', 'cli'])
})
