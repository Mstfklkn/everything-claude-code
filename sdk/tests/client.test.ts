import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { ClientError, createClient, isLoopbackUrl } from '../src/client/client.ts'
import { createApiServer } from '../src/server/server.ts'
import { streamAgent } from '../src/lib/run-agent.ts'
import { createRunService } from '../src/services/run-service.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createRegistry } from '../src/registry/agents.ts'
import { hangingQuery, newCapture, replayQuery } from './helpers/replay.ts'
import { SECRET_MARKER, successRun } from './helpers/fixtures.ts'

const TOKEN = 'client-test-token-0123456789abcdef'
const capture = newCapture()

let server: Server
let baseUrl: string

before(async () => {
  const registry = createRegistry()
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry,
    // Tasks containing HANG never finish on their own; everything else replays a full run.
    stream: (input) =>
      streamAgent(input, {
        query: input.prompt.includes('HANG')
          ? hangingQuery(successRun.slice(0, 2), capture)
          : replayQuery(successRun),
      }),
    log: () => {},
  })
  server = createApiServer({ service, registry, token: TOKEN, log: () => {} })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
)

test('listAgents returns the registry', async () => {
  const agents = await createClient({ baseUrl, token: TOKEN }).listAgents()
  assert.ok(agents.some((a) => a.name === 'planner'))
})

test('startRun with wait returns the finished run', async () => {
  const run = await createClient({ baseUrl, token: TOKEN }).startRun('planner', 'plan x', { wait: true })
  assert.equal(run.status, 'succeeded')
  assert.equal(run.result, 'Final plan text')
})

test('streamEvents yields ordered events and ends when the run does', async () => {
  const client = createClient({ baseUrl, token: TOKEN })
  const run = await client.startRun('planner', 'plan x')

  const events = []
  for await (const event of client.streamEvents(run.id)) events.push(event)

  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i + 1))
  assert.equal(events[0].type, 'status')
  assert.ok(events.some((e) => e.type === 'message' && e.data.name === 'Read'))
  assert.equal(events.at(-1)?.data.status, 'succeeded')
  assert.ok(!JSON.stringify(events).includes(SECRET_MARKER))
})

test('getRun and cancelRun work against an active run', async () => {
  const client = createClient({ baseUrl, token: TOKEN })
  const run = await client.startRun('planner', 'HANG forever')
  await new Promise((r) => setTimeout(r, 30))

  const cancelled = await client.cancelRun(run.id)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal((await client.getRun(run.id)).status, 'cancelled')
  assert.equal(capture.aborted, true, 'the agent query was aborted')
})

test('streamEvents can be stopped with an abort signal', async () => {
  const client = createClient({ baseUrl, token: TOKEN })
  const run = await client.startRun('planner', 'HANG again')
  const controller = new AbortController()

  const seen: number[] = []
  const done = (async () => {
    try {
      for await (const event of client.streamEvents(run.id, controller.signal)) {
        seen.push(event.seq)
        controller.abort()
      }
    } catch (error) {
      assert.ok(error instanceof ClientError || (error as Error).name === 'AbortError')
    }
  })()
  await done
  await client.cancelRun(run.id)

  assert.ok(seen.length >= 1)
})

test('server errors surface as ClientError with status and message', async () => {
  const bad = createClient({ baseUrl, token: 'wrong-token-wrong-token-wrong-token' })
  await assert.rejects(bad.listAgents(), (e: unknown) => e instanceof ClientError && e.status === 401)

  const client = createClient({ baseUrl, token: TOKEN })
  await assert.rejects(
    client.startRun('ghost', 'x'),
    (e: unknown) => e instanceof ClientError && e.status === 404 && /ghost/.test(e.message),
  )
})

test('an unreachable server gives a helpful message', async () => {
  const client = createClient({ baseUrl: 'http://127.0.0.1:1', token: TOKEN })
  await assert.rejects(client.listAgents(), (e: unknown) => {
    return e instanceof ClientError && e.status === 0 && /sdk:serve/.test(e.message)
  })
})

test('isLoopbackUrl only accepts local addresses', () => {
  for (const ok of ['http://127.0.0.1:8787', 'http://localhost:1', 'http://[::1]:5']) {
    assert.equal(isLoopbackUrl(ok), true, ok)
  }
  for (const bad of ['http://evil.example.com', 'http://10.0.0.5:8787', 'http://localhost.evil.com', 'not a url']) {
    assert.equal(isLoopbackUrl(bad), false, bad)
  }
})
