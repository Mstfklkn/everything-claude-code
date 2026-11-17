import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { createFileSink, dayOf, logFileName, pruneLogs } from '../src/lib/log-file.ts'
import { redactContext, redactText } from '../src/lib/log-redact.ts'
import { createLogger, defaultLog, loggerOptionsFromEnv, parseLevel } from '../src/lib/logger.ts'

let dir = ''
beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'log-core-')), 'logs')
})
afterEach(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }))

const lines = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const today = () => dayOf(new Date())

test('redactText hides tokens, long hex strings and sk- keys', () => {
  const text = `a ${'a1'.repeat(20)} b sk-abcdefghijklmnopqrst c Bearer xyz`
  assert.equal(redactText(text), 'a •••• b •••• c ••••')
})

test('redactContext hides secret-looking keys and cleans strings, nested too, without changing the input', () => {
  const input = { adminKey: 'x', token: 'y', password: 'z', Authorization: 'q', nested: { apiKey: 'k', note: `t ${'ab'.repeat(20)}` }, list: ['Bearer abc'], port: 8788, fine: 'ok' }
  const copy = JSON.parse(JSON.stringify(input))
  const out = redactContext(input) as Record<string, any>
  assert.deepEqual([out.adminKey, out.token, out.password, out.Authorization, out.nested.apiKey], ['••••', '••••', '••••', '••••', '••••'])
  assert.equal(out.nested.note, 't ••••')
  assert.deepEqual(out.list, ['••••'])
  assert.deepEqual([out.port, out.fine], [8788, 'ok'])
  assert.deepEqual(input, copy)
})

test('very deep and very long values are cut', () => {
  const out = redactContext({ deep: { a: { b: { c: { d: { e: 1 } } } } }, long: 'x'.repeat(5000) }) as Record<string, any>
  assert.equal(out.deep.a.b.c.d, '[nested]')
  assert.ok(out.long.length < 2100)
})

test('the sink writes one JSON line per call into <source>-<day>.jsonl with mode 600 inside a 700 folder', () => {
  const sink = createFileSink({ dir, source: 'panel' })
  sink.write('{"a":1}\n')
  sink.write('{"a":2}\n')
  assert.deepEqual(lines(logFileName('panel', today(), 0)), [{ a: 1 }, { a: 2 }])
  assert.equal(fs.statSync(path.join(dir, logFileName('panel', today(), 0))).mode & 0o777, 0o600)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
})

test('a file that would grow past the limit moves on to the next numbered file', () => {
  const sink = createFileSink({ dir, source: 'api', maxBytes: 30 })
  for (let i = 0; i < 4; i++) sink.write(`{"n":${i},"pad":"xxxxx"}\n`)
  const names = fs.readdirSync(dir).sort()
  assert.ok(names.length >= 2, names.join())
  assert.ok(names.includes(logFileName('api', today(), 0)) && names.includes(logFileName('api', today(), 1)))
})

test('a new day starts a new file and prunes old files of this source only', () => {
  fs.mkdirSync(dir, { recursive: true })
  const old = logFileName('api', '2020-01-01', 0)
  const other = 'panel-2020-01-01.jsonl'
  const stranger = 'notes.txt'
  for (const name of [old, other, stranger]) fs.writeFileSync(path.join(dir, name), 'x')
  let clock = new Date(2026, 5, 10, 12)
  const sink = createFileSink({ dir, source: 'api', now: () => clock, keepDays: 14 })
  sink.write('{"d":1}\n')
  clock = new Date(2026, 5, 11, 12)
  sink.write('{"d":2}\n')
  const names = fs.readdirSync(dir).sort()
  assert.equal(names.includes(old), false, 'too old')
  assert.equal(names.includes(other), true, 'other source untouched')
  assert.equal(names.includes(stranger), true, 'unrelated file untouched')
  assert.deepEqual(names.filter((n) => n.startsWith('api-')), ['api-2026-06-10.jsonl', 'api-2026-06-11.jsonl'])
})

test('pruneLogs keeps only the newest files when there are too many', () => {
  fs.mkdirSync(dir, { recursive: true })
  for (let d = 1; d <= 5; d++) fs.writeFileSync(path.join(dir, logFileName('cli', `2026-06-0${d}`, 0)), 'x')
  pruneLogs(dir, 'cli', 365, 2, new Date(2026, 5, 6))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['cli-2026-06-04.jsonl', 'cli-2026-06-05.jsonl'])
})

test('a link planted at the file name is refused, and the failure is reported once without throwing', () => {
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(path.dirname(dir), 'elsewhere.txt')
  fs.writeFileSync(target, 'keep')
  fs.symlinkSync(target, path.join(dir, logFileName('mcp', today(), 0)))
  const failures: Error[] = []
  const sink = createFileSink({ dir, source: 'mcp' }, (e) => failures.push(e))
  sink.write('{"a":1}\n')
  sink.write('{"a":2}\n')
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep')
  assert.equal(failures.length, 1)
})

test('a log folder that is a link is refused', () => {
  const real = path.join(path.dirname(dir), 'real')
  fs.mkdirSync(real)
  fs.symlinkSync(real, dir)
  const failures: Error[] = []
  createFileSink({ dir, source: 'api' }, (e) => failures.push(e)).write('x\n')
  assert.equal(failures.length, 1)
  assert.deepEqual(fs.readdirSync(real), [])
})

test('the logger writes cleaned entries with the source, honours the level and keeps the caller\'s context unchanged', () => {
  const log = createLogger({ source: 'panel', dir, level: 'warn', stderr: false })
  const context = { token: 'secret-value', user: 'user' }
  log('info', 'dropped')
  log('warn', 'kept Bearer abc', context)
  const entries = lines(logFileName('panel', today(), 0))
  assert.equal(entries.length, 1)
  assert.deepEqual([entries[0].level, entries[0].source, entries[0].message, entries[0].token, entries[0].user], ['warn', 'panel', 'kept ••••', '••••', 'user'])
  assert.equal(context.token, 'secret-value')
})

test('settings come from the environment', () => {
  assert.equal(parseLevel('debug'), 'debug')
  assert.equal(parseLevel('loud'), 'info')
  const root = '/repo'
  assert.equal(loggerOptionsFromEnv('api', root, {}).dir, '/repo/logs')
  assert.equal(loggerOptionsFromEnv('api', root, { LOG_DIR: 'var/log' }).dir, '/repo/var/log')
  assert.equal(loggerOptionsFromEnv('api', root, { LOG_TO_FILE: '0' }).dir, undefined)
  assert.equal(loggerOptionsFromEnv('api', root, { LOG_LEVEL: 'error' }).level, 'error')
})

test('the shapes of other providers\' secrets, JWTs and passwords inside URLs are hidden too', () => {
  const samples = ['ghp_abcdefghijklmnopqrstuvwxyz0123', 'AKIAABCDEFGHIJKLMNOP', 'xoxb-1234567890-abcdef', 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl', 'glpat-abcdefghijklmnop12']
  for (const sample of samples) assert.equal(redactText(`before ${sample} after`), 'before •••• after', sample)
  assert.equal(redactText('open https://admin:hunter2@example.com/path'), 'open https://••••@example.com/path')
  assert.equal(redactText('plain text with no secret'), 'plain text with no secret')
})

test('a context can never replace the fixed fields; its own keys of the same name are kept as ctx_<name>', () => {
  const log = createLogger({ source: 'panel', dir, stderr: false })
  log('info', 'real message', { level: 'error', message: 'fake', source: 'api', timestamp: 'never', extra: 1 })
  const [entry] = lines(logFileName('panel', today(), 0))
  assert.deepEqual([entry.level, entry.message, entry.source, entry.extra], ['info', 'real message', 'panel', 1])
  assert.notEqual(entry.timestamp, 'never')
  assert.deepEqual([entry.ctx_level, entry.ctx_message, entry.ctx_source, entry.ctx_timestamp], ['error', 'fake', 'api', 'never'])
})

test('the default logger cleans secrets too', () => {
  const written: string[] = []
  const original = process.stderr.write.bind(process.stderr)
  process.stderr.write = ((chunk: string) => (written.push(String(chunk)), true)) as typeof process.stderr.write
  try {
    defaultLog('warn', 'call with Bearer abc123', { token: 'x', note: 'ghp_abcdefghijklmnopqrstuvwxyz0123' })
  } finally {
    process.stderr.write = original
  }
  assert.doesNotMatch(written.join(''), /abc123|ghp_/)
  assert.match(written.join(''), /"token":"••••"/)
})

test('a folder and a file made earlier with open permissions are closed down to 700 and 600', () => {
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
  fs.chmodSync(dir, 0o755)
  const file = path.join(dir, logFileName('cli', today(), 0))
  fs.writeFileSync(file, '{"a":0}\n', { mode: 0o644 })
  fs.chmodSync(file, 0o644)
  createFileSink({ dir, source: 'cli' }).write('{"a":1}\n')
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
})

test('the size of the file is counted in memory: rotation still happens, and a file already large at the start is skipped', () => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, logFileName('team', today(), 0)), 'x'.repeat(40))
  const sink = createFileSink({ dir, source: 'team', maxBytes: 50 })
  sink.write('{"n":1,"pad":"yyyyyyyy"}\n')
  sink.write('{"n":2,"pad":"yyyyyyyy"}\n')
  const names = fs.readdirSync(dir).sort()
  assert.ok(names.includes(logFileName('team', today(), 1)), names.join())
  assert.equal(fs.statSync(path.join(dir, logFileName('team', today(), 0))).size, 40, 'the full file was left alone')
})

import { requestLogLevel } from '../src/lib/logger.ts'

test('a request is logged by outcome: errors loud, refusals as warnings, reads quiet, writes plain', () => {
  assert.deepEqual([500, 502].map((status) => requestLogLevel('GET', status)), ['error', 'error'])
  assert.deepEqual([[401, 'GET'], [403, 'POST'], [429, 'POST'], [404, 'GET']].map(([status, method]) => requestLogLevel(method as string, status as number)), ['warn', 'warn', 'warn', 'warn'])
  assert.deepEqual([['GET', 200], ['HEAD', 204], [undefined, 200]].map(([method, status]) => requestLogLevel(method as string | undefined, status as number)), ['debug', 'debug', 'info'])
  assert.deepEqual([['POST', 202], ['DELETE', 200], ['PUT', 200]].map(([method, status]) => requestLogLevel(method as string, status as number)), ['info', 'info', 'info'])
})
