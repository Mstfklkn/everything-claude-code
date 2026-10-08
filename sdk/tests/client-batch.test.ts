import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { parseArgs } from '../src/client/args.ts'
import { runCli } from '../src/client/cli.ts'
import { createClient } from '../src/client/client.ts'
import { createRegistry } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createApiServer } from '../src/server/server.ts'
import { createBatchService } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'

const TOKEN = 'cli-batch-token-0123456789abcdef01'
const spec = (name: string) => ({ name, description: name, buildPrompt: (task: string) => `${name}:${task}`, overrides: {} })

const stream: AgentStream = async function* ({ prompt, signal }) {
  if (prompt.includes('HANG')) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  yield { kind: 'tool', name: 'Agent', detail: 'helper' }
  yield prompt.includes('FAIL') ? { kind: 'result', ok: false, text: 'broke' } : { kind: 'result', ok: true, text: `answer from ${prompt}` }
}

let server: Server
let url: string
let runs: ReturnType<typeof createRunService>

before(async () => {
  const registry = createRegistry([spec('alpha'), spec('beta')])
  runs = createRunService({ repo: createInMemoryRunRepository(), registry, stream, log: () => {}, maxConcurrent: 4 })
  server = createApiServer({ service: runs, registry, token: TOKEN, log: () => {}, batches: createBatchService({ runs }) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(
  () =>
    new Promise<void>((resolve) => {
      runs.shutdown()
      server.closeAllConnections()
      server.close(() => resolve())
    }),
)

function harness() {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[], signal?: AbortSignal) =>
      runCli(argv, { AGENT_API_TOKEN: TOKEN, AGENT_API_URL: url }, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, signal),
    text: () => out.join(''),
    errors: () => err.join(''),
  }
}

test('batch arguments: several agents share one task', () => {
  assert.deepEqual(parseArgs(['batch', 'alpha,beta', 'review', 'this', '--wait']), {
    kind: 'batch', agents: ['alpha', 'beta'], task: 'review this', wait: true, json: false, url: undefined,
  })
  assert.throws(() => parseArgs(['batch', 'alpha,,', 'x']), /agent/i)
  assert.throws(() => parseArgs(['batch', 'alpha']), /task/i)
  assert.equal(parseArgs(['batch', 'do it']).kind, 'run', 'an agent named batch with a task is still a run')
})

test('the client starts, reads and cancels batches', async () => {
  const client = createClient({ baseUrl: url, token: TOKEN })
  const done = await client.startBatch(['alpha', 'beta'], 'go', { wait: true })
  assert.equal(done.status, 'succeeded')
  assert.equal((await client.getBatch(done.id)).items.length, 2)

  const hanging = await client.startBatch(['alpha'], 'HANG')
  assert.equal((await client.cancelBatch(hanging.id)).status, 'cancelled')
})

test('batch prints each agent’s events with its name, then every result', async () => {
  const h = harness()
  const code = await h.run(['batch', 'alpha,beta', 'look'])
  assert.equal(code, 0, h.errors())
  assert.match(h.text(), /\[alpha\] \[tool\] Agent -> helper/)
  assert.match(h.text(), /\[beta\] \[status\] succeeded/)
  assert.match(h.text(), /--- alpha \(succeeded\) ---\nanswer from alpha:look/)
  assert.match(h.text(), /--- beta \(succeeded\) ---\nanswer from beta:look/)
})

test('batch --wait prints only the results, and a failing item gives exit code 1', async () => {
  const h = harness()
  assert.equal(await h.run(['batch', 'alpha,beta', 'FAIL it', '--wait']), 1)
  assert.doesNotMatch(h.text(), /\[tool\]/)
  assert.match(h.text(), /--- alpha \(failed\) ---/)
  assert.match(h.text(), /broke/)
})

test('batch --json prints one JSON object per event and a final batch', async () => {
  const h = harness()
  assert.equal(await h.run(['batch', 'alpha,beta', 'look', '--json']), 0)
  const lines = h.text().trim().split('\n').map((line) => JSON.parse(line))
  assert.ok(lines.some((l) => l.data?.agent === 'alpha'))
  assert.equal(lines.at(-1).status, 'succeeded')
  assert.equal(lines.at(-1).items.length, 2)
})

test('interrupting a batch cancels it', async () => {
  const h = harness()
  const controller = new AbortController()
  const running = h.run(['batch', 'alpha,beta', 'HANG'], controller.signal)
  await new Promise((r) => setTimeout(r, 100))
  controller.abort()
  assert.equal(await running, 130)
  assert.match(h.text(), /cancelled/)
})
