import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'

import { createClient } from '../src/client/client.ts'
import { createRegistry } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createApiServer } from '../src/server/server.ts'
import { createBatchService } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'

const TOKEN = 'collab-token-0123456789abcdef0123'
const spec = (name: string) => ({ name, description: name, buildPrompt: (task: string) => `${name}:${task}`, overrides: {} })

const stream: AgentStream = async function* ({ prompt, board }) {
  board?.post(`note from ${prompt.split(':')[0]}`)
  yield { kind: 'result', ok: true, text: `answer ${prompt}` }
}

const closers: (() => Promise<void>)[] = []
after(async () => {
  for (const close of closers) await close()
})

async function serve(writeRoot?: string) {
  const registry = createRegistry([spec('alpha'), spec('beta'), spec('manager')])
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry, stream, log: () => {}, maxConcurrent: 4 })
  const server = createApiServer({ service: runs, registry, token: TOKEN, log: () => {}, batches: createBatchService({ runs, ...(writeRoot && { writeRoot, writeDirs: ['src'] }) }) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        runs.shutdown()
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return createClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: TOKEN })
}

test('different tasks, a shared goal and a board over HTTP', async () => {
  const client = await serve()
  const batch = await client.startBatchItems(
    [{ agent: 'alpha', task: 'first' }, { agent: 'beta', task: 'second' }],
    { wait: true, goal: 'Check the parser', talk: true },
  )
  assert.equal(batch.status, 'succeeded')
  assert.match(batch.items[0].task, /Check the parser/)
  assert.match(batch.items[1].task, /second/)
  const board = await client.getBatchBoard(batch.id)
  assert.deepEqual(board.map((note) => note.agent).sort(), ['alpha', 'beta'])
})

test('the same agents on one task can talk too', async () => {
  const client = await serve()
  const batch = await client.startBatch(['alpha', 'beta'], 'look', { wait: true, talk: true })
  assert.equal((await client.getBatchBoard(batch.id)).length, 2)
})

test('a batch that did not ask to talk has no board, and bad options are a 400', async () => {
  const client = await serve()
  const plain = await client.startBatch(['alpha'], 'x', { wait: true })
  await assert.rejects(client.getBatchBoard(plain.id), /no board/)
  await assert.rejects(client.startBatch(['alpha'], 'x', { talk: 'yes' as never }), /talk/)
  await assert.rejects(client.startBatch(['alpha'], 'x', { goal: '   ' }), /goal/)
})

test('write and the list of changes over HTTP', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'http-w-')))
  closers.push(async () => fs.rmSync(dir, { recursive: true, force: true }))
  const client = await serve(dir)
  await assert.rejects((await serve()).startBatch(['alpha'], 'x', { talk: true, write: true }), /AGENT_ALLOW_WRITE/)
  const batch = await client.startBatch(['alpha'], 'x', { wait: true, talk: true, write: true })
  assert.deepEqual(await client.getBatchChanges(batch.id), [])
  const plain = await client.startBatch(['alpha'], 'x', { wait: true, talk: true })
  await assert.rejects(client.getBatchChanges(plain.id), /does not write/)
})

test('merge over HTTP: the summary arrives with the finished batch, and a bad merge is a 400/404', async () => {
  const client = await serve()
  const batch = await client.startBatch(['alpha', 'beta'], 'look', { wait: true, merge: 'manager' })
  assert.equal(batch.summary?.status, 'succeeded')
  assert.match(batch.summary?.result ?? '', /answer manager:/)
  await assert.rejects(client.startBatch(['alpha'], 'x', { merge: 'ghost' }), /Unknown agent/)
  await assert.rejects(client.startBatch(['alpha'], 'x', { merge: 5 as never }), /merge/)
})
