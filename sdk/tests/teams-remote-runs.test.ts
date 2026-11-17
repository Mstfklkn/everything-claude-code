import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ClientError, type AgentClient } from '../src/client/client.ts'
import { createRegistry } from '../src/registry/agents.ts'
import type { Run } from '../src/repositories/run-repo.ts'
import { ApiError } from '../src/server/errors.ts'
import { costCeilingFor, createRemoteRuns } from '../src/teams/remote-runs.ts'

const run = (overrides: Partial<Run> = {}): Run => ({ id: 'r1', agent: 'planner', task: 't', status: 'running', createdAt: 1, ...overrides })
const registry = createRegistry()

/** A client that answers from a script; every call is written down. */
function fakeClient(script: { start?: () => Promise<Run>; get?: () => Promise<Run>; cancel?: () => Promise<Run> }) {
  const calls: string[] = []
  const client = {
    startRun: async (agent: string, task: string) => (calls.push(`start ${agent} ${task}`), (script.start ?? (async () => run()))()),
    getRun: async (id: string) => (calls.push(`get ${id}`), (script.get ?? (async () => run({ status: 'succeeded' })))()),
    cancelRun: async (id: string) => (calls.push(`cancel ${id}`), (script.cancel ?? (async () => run({ status: 'cancelled' })))()),
  } as unknown as AgentClient
  return { client, calls }
}
const remote = (client: AgentClient, extra: object = {}) => createRemoteRuns({ client, registry, sleep: async () => {}, ...extra })

test('a run is started on the API with the agent and the task', async () => {
  const { client, calls } = fakeClient({})
  const started = await remote(client).start('planner', 'plan it')
  assert.equal(started.id, 'r1')
  assert.deepEqual(calls, ['start planner plan it'])
})

test('a refusal of the API (a full queue, an unknown agent) becomes the ApiError the runner waits out or reports', async () => {
  for (const status of [429, 404, 400]) {
    const { client } = fakeClient({ start: async () => { throw new ClientError(status, `no ${status}`) } })
    await assert.rejects(remote(client).start('planner', 't'), (error: unknown) => error instanceof ApiError && error.statusCode === status && error.message === `no ${status}`)
  }
})

test('a problem that is not a refusal (the API is down) is not turned into one', async () => {
  const { client } = fakeClient({ start: async () => { throw new ClientError(0, 'unreachable') } })
  await assert.rejects(remote(client).start('planner', 't'), (error: unknown) => error instanceof ClientError && error.status === 0)
})

test('wait looks at the run until it reaches a final state, and gives that run back', async () => {
  const answers = [run({ status: 'queued' }), run({ status: 'running' }), run({ status: 'succeeded', result: 'done' })]
  const { client, calls } = fakeClient({ get: async () => answers.shift() as Run })
  const finished = await remote(client).wait('r1')
  assert.deepEqual([finished.status, finished.result], ['succeeded', 'done'])
  assert.equal(calls.filter((call) => call.startsWith('get')).length, 3)
})

test('one failed look does not end the wait, but five in a row do, with a failed run that says why', async () => {
  let looks = 0
  const flaky = fakeClient({ get: async () => { looks += 1; if (looks === 2) throw new ClientError(0, 'blip'); return run({ status: looks < 4 ? 'running' : 'failed', error: 'agent failed' }) } })
  assert.equal((await remote(flaky.client).wait('r1')).error, 'agent failed')

  const gone = fakeClient({ get: async () => { throw new ClientError(0, 'connection refused') } })
  const result = await remote(gone.client, { now: () => 42 }).wait('r9')
  assert.deepEqual([result.id, result.status, result.createdAt], ['r9', 'failed', 42])
  assert.match(result.error ?? '', /stopped answering.*connection refused/)
  assert.equal(gone.calls.length, 5)
})

test('cancel asks the API to cancel the run', async () => {
  const { client, calls } = fakeClient({})
  await remote(client).cancel('r1')
  assert.deepEqual(calls, ['cancel r1'])
})

test('the budget of an agent comes from its own file, and an unknown agent is a 404', () => {
  assert.ok(costCeilingFor(registry, 'planner') > 0)
  assert.throws(() => costCeilingFor(registry, 'nobody'), (error: unknown) => error instanceof ApiError && error.statusCode === 404)
  assert.equal(remote(fakeClient({}).client).costCeilingUsd('planner'), costCeilingFor(registry, 'planner'))
})
