import { test, after } from 'node:test'
import assert from 'node:assert/strict'

import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createBatchService } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'

const names = ['alpha', 'beta', 'gamma', 'manager']
const specs: AgentSpec[] = names.map((name) => ({ name, description: name, buildPrompt: (task) => `${name}:${task}`, overrides: {} }))

const closers: (() => void)[] = []
after(() => closers.forEach((close) => close()))

const prompts: string[] = []
const stream: AgentStream = async function* ({ prompt, signal }) {
  prompts.push(prompt)
  if (prompt.includes('HANG')) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  if (prompt.startsWith('manager:')) yield { kind: 'result', ok: true, text: 'MERGED REPORT' }
  else yield prompt.includes('FAIL') ? { kind: 'result', ok: false, text: 'nope' } : { kind: 'result', ok: true, text: `answer of ${prompt.split(':')[0]}` }
}

function build(options: { maxCostUsd?: number } = {}) {
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8 })
  const batches = createBatchService({ runs, ...options })
  closers.push(() => runs.shutdown())
  return { batches, runs }
}
const items = (...tasks: string[]) => tasks.slice(0, 3).map((task, i) => ({ agent: names[i], task }))

test('without merge there is no summary', async () => {
  const { batches } = build()
  const done = await batches.wait(batches.start(items('a', 'b')).id)
  assert.equal(done.summary, undefined)
})

test('with merge the chosen agent combines the answers into one report, and wait resolves after it', async () => {
  prompts.length = 0
  const { batches } = build()
  const started = batches.start(items('a', 'b'), { merge: 'manager', goal: 'Check login' })
  assert.deepEqual(started.summary, { agent: 'manager', status: 'pending' })
  const done = await batches.wait(started.id)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.summary?.status, 'succeeded')
  assert.equal(done.summary?.result, 'MERGED REPORT')
  const mergePrompt = prompts.find((prompt) => prompt.startsWith('manager:')) ?? ''
  assert.match(mergePrompt, /answer of alpha/)
  assert.match(mergePrompt, /answer of beta/)
  assert.match(mergePrompt, /Check login/)
  assert.deepEqual(batches.get(started.id).summary, done.summary)
})

test('a failed item is told to the merging agent as a failure, and only answers are treated as results', async () => {
  prompts.length = 0
  const { batches } = build()
  const done = await batches.wait(batches.start(items('a', 'FAIL'), { merge: 'manager' }).id)
  assert.equal(done.status, 'partial')
  assert.equal(done.summary?.status, 'succeeded')
  assert.match(prompts.find((prompt) => prompt.startsWith('manager:')) ?? '', /beta \(failed\)/)
})

test('when nothing succeeded there is nothing to combine', async () => {
  const { batches } = build()
  const done = await batches.wait(batches.start(items('FAIL', 'FAIL'), { merge: 'manager' }).id)
  assert.equal(done.summary?.status, 'skipped')
})

test('cancelling the batch skips the merge, even when some answers had arrived', async () => {
  const { batches } = build()
  const started = batches.start(items('a', 'HANG'), { merge: 'manager' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  batches.cancel(started.id)
  const done = await batches.wait(started.id)
  assert.equal(done.summary?.status, 'skipped')
})

test('an unknown merge agent starts nothing; the merge run counts in the cost limit', () => {
  const { batches } = build({ maxCostUsd: 3 })
  assert.throws(() => batches.start(items('a'), { merge: 'ghost' }), (e: any) => e.statusCode === 404)
  assert.throws(() => batches.start(items('a', 'b', 'c'), { merge: 'manager' }), (e: any) => e.statusCode === 400 && /cost/.test(e.message))
  for (const merge of [5, '', '  ']) assert.throws(() => batches.start(items('a'), { merge: merge as never }), (e: any) => e.statusCode === 400)
})

test('long answers are cut so the merge task stays within the task limit', async () => {
  prompts.length = 0
  const longStream: AgentStream = async function* ({ prompt }) {
    prompts.push(prompt)
    yield { kind: 'result', ok: true, text: prompt.startsWith('manager:') ? 'ok' : 'x'.repeat(50_000) }
  }
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream: longStream, log: () => {}, maxConcurrent: 8 })
  closers.push(() => runs.shutdown())
  const batches = createBatchService({ runs })
  const done = await batches.wait(batches.start(items('a', 'b', 'c'), { merge: 'manager' }).id)
  assert.equal(done.summary?.status, 'succeeded')
  assert.ok((prompts.find((prompt) => prompt.startsWith('manager:')) ?? '').length < 10_100)
})
