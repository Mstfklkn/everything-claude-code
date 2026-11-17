import { test, after } from 'node:test'
import assert from 'node:assert/strict'

import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createBatchService, MAX_BATCH_ITEMS, MAX_TALKING_ITEMS, type BatchEvent } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream, type AgentStreamInput } from '../src/services/run-service.ts'

const names = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta', 'eta']
const specs: AgentSpec[] = names.map((name) => ({ name, description: name, buildPrompt: (task) => `${name}:${task}`, overrides: {} }))

const closers: (() => void)[] = []
after(() => closers.forEach((close) => close()))

const seen: AgentStreamInput[] = []
/** Every run posts "<agent> was here" when it has a board, then answers with what it read. */
const stream: AgentStream = async function* (input) {
  seen.push(input)
  if (input.board) {
    input.board.post(`${input.prompt.split(':')[0]} was here`)
    yield { kind: 'tool', name: 'board_post' }
  }
  yield { kind: 'result', ok: true, text: `board: ${input.board ? input.board.read().length : 'none'}` }
}

function build() {
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8 })
  const batches = createBatchService({ runs })
  closers.push(() => runs.shutdown())
  return { batches }
}

const items = (...tasks: string[]) => tasks.map((task, i) => ({ agent: names[i], task }))

test('a shared goal is put in front of every item\'s own task', async () => {
  seen.length = 0
  const { batches } = build()
  const done = await batches.wait(batches.start(items('part one', 'part two'), { goal: 'Review the login flow' }).id)
  assert.equal(done.status, 'succeeded')
  assert.match(done.items[0].task, /Review the login flow/)
  assert.match(done.items[0].task, /part one/)
  assert.match(seen[1].prompt, /part two/)
})

test('without options nothing changes: no goal text, no board', async () => {
  seen.length = 0
  const { batches } = build()
  const done = await batches.wait(batches.start(items('a', 'b')).id)
  assert.equal(done.items[0].task, 'a')
  assert.ok(seen.every((input) => input.board === undefined))
  assert.throws(() => batches.board(done.id), (e: any) => e.statusCode === 404)
})

test('"talk" gives every run a board of the same batch and tells it how to use it', async () => {
  seen.length = 0
  const { batches } = build()
  const started = batches.start(items('a', 'b', 'c'), { talk: true })
  const done = await batches.wait(started.id)
  assert.equal(done.status, 'succeeded')
  assert.ok(seen.every((input) => input.board !== undefined))
  assert.match(seen[0].prompt, /board_read/)
  assert.deepEqual(batches.board(started.id).map((m) => m.agent).sort(), ['alpha', 'beta', 'gamma'])
})

test('the same agent twice in one batch posts under different names', async () => {
  const { batches } = build()
  const started = batches.start([{ agent: 'alpha', task: 'x' }, { agent: 'alpha', task: 'y' }], { talk: true })
  await batches.wait(started.id)
  const authors = new Set(batches.board(started.id).map((m) => m.agent))
  assert.equal(authors.size, 2)
})

test('talking batches are limited to 5 items, plain ones keep their limit', () => {
  const { batches } = build()
  assert.equal(MAX_TALKING_ITEMS, 5)
  assert.ok(MAX_BATCH_ITEMS >= MAX_TALKING_ITEMS)
  const six = names.slice(0, 6).map((agent) => ({ agent, task: 't' }))
  assert.throws(() => batches.start(six, { talk: true }), (e: any) => e.statusCode === 400 && /5/.test(e.message))
  assert.equal(batches.start(six).items.length, 6)
})

test('goal and talk are checked', () => {
  const { batches } = build()
  for (const options of [{ goal: 5 }, { goal: '  ' }, { goal: 'x'.repeat(2001) }, { talk: 'yes' }]) {
    assert.throws(() => batches.start(items('a'), options as never), (e: any) => e.statusCode === 400, JSON.stringify(options))
  }
})

test('board posts show up in the batch event stream', async () => {
  const { batches } = build()
  const events: BatchEvent[] = []
  const started = batches.start(items('a', 'b'), { talk: true })
  batches.subscribe(started.id, (event) => events.push(event))
  await batches.wait(started.id)
  const posts = events.filter((event) => event.data.board === true)
  assert.ok(posts.length >= 1)
  assert.equal(typeof posts[0].data.agent, 'string')
  assert.equal(typeof posts[0].data.text, 'string')
})

test('names that cannot clash with an agent name are used when an agent appears twice', async () => {
  const { batches } = build()
  const started = batches.start([{ agent: 'alpha', task: 'x' }, { agent: 'alpha', task: 'y' }], { talk: true })
  await batches.wait(started.id)
  assert.deepEqual([...new Set(batches.board(started.id).map((m) => m.agent))].sort(), ['alpha#1', 'alpha#2'])
})

test('a goal and a task that are too long together are refused with a clear message', () => {
  const { batches } = build()
  assert.throws(
    () => batches.start([{ agent: 'alpha', task: 'x'.repeat(9_900) }], { goal: 'g'.repeat(500) }),
    (e: any) => e.statusCode === 400 && /goal/.test(e.message) && /10000/.test(e.message),
  )
})

test('a finished batch sends its board notes before the final event', async () => {
  const { batches } = build()
  const started = batches.start(items('a', 'b'), { talk: true })
  await batches.wait(started.id)
  const events: BatchEvent[] = []
  const stop = batches.subscribe(started.id, (event) => events.push(event))
  stop()
  const final = events.findIndex((event) => event.data.batch === true)
  const lastNote = events.map((event) => event.data.board === true).lastIndexOf(true)
  assert.ok(lastNote >= 0, 'notes are replayed')
  assert.ok(final > lastNote, `final event (${final}) must come after the last note (${lastNote})`)
})

test('the batch says whether its runs talk and whether they write', async () => {
  const { batches } = build()
  assert.equal(batches.start(items('a')).talk, undefined)
  const talking = batches.start(items('a', 'b'), { talk: true })
  assert.equal(talking.talk, true)
  assert.equal(batches.get(talking.id).talk, true)
  assert.equal(talking.write, undefined)
})
