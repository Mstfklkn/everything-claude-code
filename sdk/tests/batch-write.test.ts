import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { readAllowWrite, readWriteDirs } from '../src/server/config.ts'
import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createBatchService } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream, type AgentStreamInput } from '../src/services/run-service.ts'

const names = ['alpha', 'beta', 'gamma']
const specs: AgentSpec[] = names.map((name) => ({ name, description: name, buildPrompt: (task) => `${name}:${task}`, overrides: {} }))

let root: string
before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-')))
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(path.join(root, 'src', 'shared.ts'), 'export const x = 1\n')
})
const closers: (() => void)[] = []
after(() => {
  closers.forEach((close) => close())
  fs.rmSync(root, { recursive: true, force: true })
})

const seen: AgentStreamInput[] = []
/** Each run tries to append its own name to src/shared.ts; the run that cannot says so on the board. */
const stream: AgentStream = async function* (input) {
  seen.push(input)
  const who = input.prompt.split(':')[0]
  try {
    input.files?.edit('src/shared.ts', 'export const x = 1\n', `export const x = 1\n// ${who}\n`)
    yield { kind: 'result', ok: true, text: 'edited' }
  } catch (error) {
    input.board?.post(`${who} was refused: ${error instanceof Error ? error.message : ''}`)
    yield { kind: 'result', ok: true, text: 'refused' }
  }
}

function build(allowWrite: boolean) {
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8 })
  const batches = createBatchService({ runs, ...(allowWrite && { writeRoot: root, writeDirs: ['src'] }) })
  closers.push(() => runs.shutdown())
  return { batches }
}
const items = (...tasks: string[]) => tasks.map((task, i) => ({ agent: names[i], task }))

test('a batch cannot write unless the server allows it', () => {
  const { batches } = build(false)
  assert.throws(() => batches.start(items('a'), { talk: true, write: true }), (e: any) => e.statusCode === 403 && /AGENT_ALLOW_WRITE/.test(e.message))
})

test('writing needs talking, and a bad flag is refused', () => {
  const { batches } = build(true)
  assert.throws(() => batches.start(items('a'), { write: true }), (e: any) => e.statusCode === 400 && /talk/.test(e.message))
  assert.throws(() => batches.start(items('a'), { talk: true, write: 'yes' as never }), (e: any) => e.statusCode === 400)
})

test('without write nobody gets file access, even when the server allows it', async () => {
  seen.length = 0
  const { batches } = build(true)
  await batches.wait(batches.start(items('a', 'b'), { talk: true }).id)
  assert.ok(seen.every((input) => input.files === undefined))
  assert.throws(() => batches.changes(batches.list()[0].id), (e: any) => e.statusCode === 404)
})

test('agents that write at the same time share one file without losing an edit', async () => {
  seen.length = 0
  const { batches } = build(true)
  const started = batches.start(items('a', 'b', 'c'), { talk: true, write: true })
  const done = await batches.wait(started.id)
  assert.equal(done.status, 'succeeded')
  const file = fs.readFileSync(path.join(root, 'src', 'shared.ts'), 'utf8')
  const winners = done.items.filter((item) => item.result === 'edited').length
  assert.equal(winners, 1, 'one claim at a time: the others were refused')
  assert.equal((file.match(/^\/\/ /gm) ?? []).length, 1)
  assert.equal(batches.changes(started.id).length, 1)
  const notes = batches.board(started.id).map((note) => note.text)
  assert.ok(notes.some((text) => /refused: .*is being changed by/.test(text)), 'the refusal names the holder')
  assert.ok(notes.some((text) => /src\/shared\.ts/.test(text) && /edit/.test(text)), 'the change is announced on the board')
})

test('the run prompt tells the agent about the file tools', async () => {
  seen.length = 0
  const { batches } = build(true)
  await batches.wait(batches.start(items('a'), { talk: true, write: true }).id)
  assert.match(seen[0].prompt, /file_edit/)
  assert.match(seen[0].prompt, /file_release/)
})

test('AGENT_ALLOW_WRITE is read strictly', () => {
  assert.equal(readAllowWrite({}), false)
  assert.equal(readAllowWrite({ AGENT_ALLOW_WRITE: '' }), false)
  assert.equal(readAllowWrite({ AGENT_ALLOW_WRITE: '0' }), false)
  assert.equal(readAllowWrite({ AGENT_ALLOW_WRITE: '1' }), true)
  assert.throws(() => readAllowWrite({ AGENT_ALLOW_WRITE: 'true' }), /AGENT_ALLOW_WRITE/)
})

test('AGENT_WRITE_DIRS must list safe folders, and writing needs it', () => {
  assert.deepEqual(readWriteDirs({ AGENT_ALLOW_WRITE: '1', AGENT_WRITE_DIRS: 'src, docs/guides' }), ['src', 'docs/guides'])
  assert.deepEqual(readWriteDirs({}), [])
  assert.throws(() => readWriteDirs({ AGENT_ALLOW_WRITE: '1' }), /AGENT_WRITE_DIRS/)
  for (const bad of ['/etc', '../x', 'sdk', 'tests', '.git', 'src/.hidden', '.', '']) {
    assert.throws(() => readWriteDirs({ AGENT_ALLOW_WRITE: '1', AGENT_WRITE_DIRS: bad }), /AGENT_WRITE_DIRS/, bad)
  }
})
