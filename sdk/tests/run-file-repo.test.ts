import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { createFileRunRepository, INTERRUPTED } from '../src/repositories/run-file-repo.ts'
import type { Run } from '../src/repositories/run-repo.ts'

const base: Run = { id: 'r1', agent: 'planner', task: 't', status: 'queued', createdAt: 1 }
let root = ''
let dir = ''
const failures: Error[] = []
const open = (extra: Partial<Parameters<typeof createFileRunRepository>[0]> = {}) => createFileRunRepository({ dir, onFailure: (e) => failures.push(e), now: () => 1_000_000, ...extra })
const readJson = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'run-file-repo-')))
  dir = path.join(root, 'runs')
  failures.length = 0
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

// ---- the same behaviour as the in-memory store ----

test('create, get, update and list work as in memory, and stored runs are frozen', () => {
  const repo = open()
  const created = repo.create(base)
  assert.ok(Object.isFrozen(created))
  assert.equal(repo.get('r1')?.task, 't')
  assert.equal(repo.get('missing'), undefined)
  const updated = repo.update('r1', { status: 'running', startedAt: 5 })
  assert.notEqual(updated, created)
  assert.equal(created.status, 'queued', 'the old object is untouched')
  assert.throws(() => repo.update('nope', { status: 'running' }), /not found/i)
  repo.create({ ...base, id: 'r2', createdAt: 2 })
  assert.deepEqual(repo.list().map((r) => r.id), ['r2', 'r1'])
})

test('events get increasing sequence numbers', () => {
  const repo = open()
  repo.create(base)
  assert.equal(repo.appendEvent('r1', 'status', { status: 'queued' }).seq, 1)
  assert.equal(repo.appendEvent('r1', 'message', { line: 'x' }).seq, 2)
  assert.deepEqual(repo.events('r1').map((e) => e.seq), [1, 2])
})

test('retention drops the oldest finished run with its files, never an active one', () => {
  const repo = open({ maxRuns: 2 })
  repo.create({ ...base, id: 'old', status: 'succeeded', createdAt: 1 })
  repo.appendEvent('old', 'status', { status: 'succeeded' })
  repo.create({ ...base, id: 'active', status: 'running', createdAt: 2 })
  repo.create({ ...base, id: 'new', status: 'queued', createdAt: 3 })
  assert.equal(repo.get('old'), undefined)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['active.json', 'new.json'])
})

// ---- the disk ----

test('a run and its events are written as private files', () => {
  const repo = open()
  repo.create({ ...base, status: 'running' })
  repo.appendEvent('r1', 'status', { status: 'running' })
  repo.update('r1', { status: 'succeeded', result: 'done', finishedAt: 9 })
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  for (const name of ['r1.json', 'r1.events.jsonl']) assert.equal(fs.statSync(path.join(dir, name)).mode & 0o777, 0o600, name)
  assert.deepEqual([readJson('r1.json').status, readJson('r1.json').result], ['succeeded', 'done'])
  assert.equal(fs.readdirSync(dir).some((name) => name.endsWith('.tmp')), false, 'no half-written file is left')
})

test('a second repository on the same folder sees the history of the first', () => {
  const first = open()
  first.create({ ...base, id: 'a', status: 'succeeded', result: 'r', createdAt: 5 })
  first.appendEvent('a', 'message', { line: 'hello' })
  first.appendEvent('a', 'status', { status: 'succeeded' })
  const second = open()
  assert.deepEqual(second.list().map((r) => [r.id, r.status, r.result]), [['a', 'succeeded', 'r']])
  assert.deepEqual(second.events('a').map((e) => [e.seq, e.type, e.data]), [[1, 'message', { line: 'hello' }], [2, 'status', { status: 'succeeded' }]])
})

test('a run that was active when the process stopped is failed, with a reason, and stays so', () => {
  const first = open()
  first.create({ ...base, id: 'q', status: 'queued' })
  first.create({ ...base, id: 'r', status: 'running', startedAt: 2 })
  first.create({ ...base, id: 'd', status: 'succeeded' })
  const second = open()
  assert.deepEqual(['q', 'r', 'd'].map((id) => second.get(id)?.status), ['failed', 'failed', 'succeeded'])
  assert.equal(second.get('r')?.error, INTERRUPTED)
  assert.equal(second.get('r')?.finishedAt, 1_000_000)
  assert.equal(readJson('r.json').status, 'failed', 'and it is written')
  assert.equal(open().get('r')?.error, INTERRUPTED)
})

test('secret-looking text is hidden on disk, while the run in memory is as it was', () => {
  const repo = open()
  const secret = `Bearer abc123 and ghp_${'a'.repeat(30)}`
  repo.create({ ...base, task: `use ${secret}` })
  repo.update('r1', { status: 'failed', error: secret, result: `out ${secret}` })
  repo.appendEvent('r1', 'message', { line: secret, token: 'x' })
  const text = fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('\n')
  assert.doesNotMatch(text, /abc123|ghp_/)
  assert.match(text, /••••/)
  assert.match(repo.get('r1')?.task ?? '', /abc123/, 'memory keeps the real text for the live run')
})

test('very long text is cut on disk', () => {
  const repo = open()
  repo.create({ ...base, result: 'x'.repeat(2_000_000) })
  assert.ok(readJson('r1.json').result.length < 1_100_000)
})

test('old finished runs are dropped at the start; active ones are not old enough to matter', () => {
  const day = 24 * 60 * 60 * 1000
  const first = open({ now: () => 100 * day })
  first.create({ ...base, id: 'old', status: 'succeeded', createdAt: 1 * day })
  first.create({ ...base, id: 'recent', status: 'succeeded', createdAt: 95 * day })
  const second = open({ now: () => 100 * day, keepDays: 14 })
  assert.deepEqual(second.list().map((r) => r.id), ['recent'])
  assert.equal(fs.existsSync(path.join(dir, 'old.json')), false)
})

test('past the limit at the start the oldest finished runs are dropped with their files', () => {
  const first = open({ maxRuns: 50 })
  for (let i = 1; i <= 5; i++) first.create({ ...base, id: `r${i}`, status: 'succeeded', createdAt: i })
  const second = open({ maxRuns: 3 })
  assert.deepEqual(second.list().map((r) => r.id), ['r5', 'r4', 'r3'])
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(), ['r3.json', 'r4.json', 'r5.json'])
})

test('broken files, files with another name and links are skipped, and a run id cannot name a path', () => {
  const first = open()
  first.create({ ...base, id: 'good' })
  fs.writeFileSync(path.join(dir, 'bad.json'), '{not json')
  fs.writeFileSync(path.join(dir, 'wrong.json'), JSON.stringify({ ...base, id: 'other' }))
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x')
  const target = path.join(root, 'elsewhere.json')
  fs.writeFileSync(target, JSON.stringify({ ...base, id: 'linked' }))
  fs.symlinkSync(target, path.join(dir, 'linked.json'))
  const second = open()
  assert.deepEqual(second.list().map((r) => r.id), ['good'])
  for (const bad of ['../x', 'a/b', '', 'a.b', '.hidden']) assert.throws(() => second.create({ ...base, id: bad }), /Invalid run id/, bad)
})

test('a folder that is a link is refused: runs stay in memory and the failure is reported once', () => {
  const real = path.join(root, 'real')
  fs.mkdirSync(real)
  fs.symlinkSync(real, dir)
  const repo = open()
  repo.create(base)
  repo.update('r1', { status: 'running' })
  assert.equal(repo.get('r1')?.status, 'running')
  assert.deepEqual(fs.readdirSync(real), [])
  assert.equal(failures.length, 1)
})

test('a disk that cannot be written does not stop a run', () => {
  const repo = open()
  repo.create(base)
  fs.chmodSync(dir, 0o500)
  try {
    assert.doesNotThrow(() => repo.update('r1', { status: 'running' }))
    assert.doesNotThrow(() => repo.appendEvent('r1', 'status', { status: 'running' }))
    assert.equal(repo.get('r1')?.status, 'running')
    assert.equal(failures.length, 1, 'reported once')
  } finally {
    fs.chmodSync(dir, 0o700)
  }
})

// ---- the settings of the API process ----

import { runRepositoryFromEnv } from '../src/repositories/from-env.ts'

test('RUNS_DIR picks the folder, RUNS_TO_FILE=0 keeps the history in memory, and a bad RUNS_KEEP_DAYS is one clear error', () => {
  const log = () => {}
  const repo = runRepositoryFromEnv(root, { RUNS_DIR: 'history' }, log)
  repo.create(base)
  assert.ok(fs.existsSync(path.join(root, 'history', 'r1.json')))

  const memoryOnly = runRepositoryFromEnv(root, { RUNS_TO_FILE: '0', RUNS_DIR: 'never' }, log)
  memoryOnly.create({ ...base, id: 'm1' })
  assert.equal(fs.existsSync(path.join(root, 'never')), false)

  for (const bad of ['0', '400', 'abc', '1.5']) assert.throws(() => runRepositoryFromEnv(root, { RUNS_KEEP_DAYS: bad }, log), /Invalid RUNS_KEEP_DAYS/, bad)
  assert.equal(runRepositoryFromEnv(root, { RUNS_DIR: 'history' }, log).get('r1')?.status, 'failed', 'a new process reads the old one, and ends its active run')
})

test('a run store that cannot use its folder tells the log once and the API goes on', () => {
  fs.writeFileSync(path.join(root, 'file-not-folder'), 'x')
  const messages: string[] = []
  const repo = runRepositoryFromEnv(root, { RUNS_DIR: 'file-not-folder' }, (_level, message) => void messages.push(message))
  repo.create(base)
  assert.equal(repo.get('r1')?.id, 'r1')
  assert.deepEqual(messages, ['run history not writable; runs stay in memory'])
})

// ---- with the real run service ----

import { createRegistry } from '../src/registry/agents.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'

test('a run made through the service is still there after a restart, with its events, and a run cut off by the restart is failed', async () => {
  const stream: AgentStream = async function* () {
    yield { kind: 'text', text: 'working with Bearer topsecret123' }
    yield { kind: 'result', ok: true, text: 'plan ready' }
  }
  const hang: AgentStream = async function* ({ signal }) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  const firstProcess = createRunService({ repo: open(), registry: createRegistry(), stream, log: () => {} })
  const done = await firstProcess.wait(firstProcess.start('planner', 'build x').id)
  assert.equal(done.status, 'succeeded')

  const cutOff = createRunService({ repo: open(), registry: createRegistry(), stream: hang, log: () => {} })
  const running = cutOff.start('planner', 'never finishes')
  await new Promise((resolve) => setTimeout(resolve, 30))
  // The process "stops" here without cancelling: nothing more is written.

  const secondProcess = createRunService({ repo: open(), registry: createRegistry(), stream, log: () => {} })
  assert.equal(secondProcess.get(done.id).result, 'plan ready')
  assert.ok(secondProcess.get(done.id).finishedAt !== undefined)
  assert.equal(secondProcess.get(running.id).status, 'failed')
  assert.equal(secondProcess.get(running.id).error, INTERRUPTED)
  const events = secondProcess.list().length
  assert.equal(events, 2)
  const onDisk = fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('\n')
  assert.doesNotMatch(onDisk, /topsecret123/)
  cutOff.shutdown()
})
