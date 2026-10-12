import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { createMcpServer } from '../src/mcp/server.ts'
import { ClientError, type AgentClient } from '../src/client/client.ts'
import type { Run } from '../src/repositories/run-repo.ts'

const baseRun: Run = { id: 'r1', agent: 'planner', task: 't', status: 'succeeded', result: 'the plan', createdAt: 1 }

function fakeClient(overrides: Partial<AgentClient> = {}): AgentClient & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    listAgents: async () => [{ name: 'planner', description: 'Plans things.' }],
    startRun: async (...args) => {
      calls.push(args)
      return baseRun
    },
    listRuns: async () => [],
    getRun: async () => baseRun,
    cancelRun: async () => baseRun,
    streamEvents: async function* () {},
    ...overrides,
  }
}

async function connect(client: AgentClient) {
  const server = createMcpServer(client)
  const mcp = new Client({ name: 'test', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), mcp.connect(b)])
  return mcp
}

const textOf = (result: unknown): string =>
  ((result as { content: { text: string }[] }).content[0]).text

test('exposes exactly list_agents and run_agent', async () => {
  const mcp = await connect(fakeClient())
  const { tools } = await mcp.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), ['list_agents', 'run_agent'])
})

test('run_agent description states the sandbox limits and the injection risk', async () => {
  const mcp = await connect(fakeClient())
  const tool = (await mcp.listTools()).tools.find((t) => t.name === 'run_agent')
  assert.match(tool?.description ?? '', /read-only/i)
  assert.match(tool?.description ?? '', /cannot see your project/i)
  assert.match(tool?.description ?? '', /untrusted/i)
})

test('list_agents returns names and descriptions', async () => {
  const mcp = await connect(fakeClient())
  const text = textOf(await mcp.callTool({ name: 'list_agents', arguments: {} }))
  assert.match(text, /planner/)
  assert.match(text, /Plans things\./)
})

test('run_agent waits for the run and returns its result', async () => {
  const client = fakeClient()
  const mcp = await connect(client)
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'plan it' } })
  assert.equal(textOf(result), 'the plan')
  assert.equal(result.isError, undefined)
  assert.deepEqual(client.calls[0].slice(0, 2), ['planner', 'plan it'])
  assert.equal((client.calls[0][2] as { wait: boolean }).wait, true)
})

test('run_agent strips control characters from the result', async () => {
  const mcp = await connect(fakeClient({ startRun: async () => ({ ...baseRun, result: 'ok\u001b[31m red\u0000' }) }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(textOf(result), 'ok[31m red')
})

test('run_agent reports a failed run as a tool error', async () => {
  const failed = { ...baseRun, status: 'failed' as const, result: undefined, error: 'Agent run failed' }
  const mcp = await connect(fakeClient({ startRun: async () => failed }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(result.isError, true)
  assert.match(textOf(result), /failed.*Agent run failed/)
})

test('run_agent reports a cancelled run as a tool error', async () => {
  const mcp = await connect(fakeClient({ startRun: async () => ({ ...baseRun, status: 'cancelled', result: undefined }) }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(result.isError, true)
  assert.match(textOf(result), /cancelled/)
})

test('an unreachable server gives the start-the-server hint', async () => {
  const down = new ClientError(0, 'Cannot reach http://127.0.0.1:8787. Is the server running? Start it with: npm run sdk:serve')
  const mcp = await connect(fakeClient({ startRun: async () => { throw down } }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(result.isError, true)
  assert.match(textOf(result), /npm run sdk:serve/)
})

test('API errors such as 429 reach the caller with their message', async () => {
  const busy = new ClientError(429, 'Too many active runs')
  const mcp = await connect(fakeClient({ startRun: async () => { throw busy } }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(result.isError, true)
  assert.match(textOf(result), /Too many active runs/)
})

test('unexpected errors are not leaked', async () => {
  const mcp = await connect(fakeClient({ startRun: async () => { throw new Error('secret path /Users/x/.env') } }))
  const result = await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.equal(result.isError, true)
  assert.doesNotMatch(textOf(result), /secret|\.env/)
})

test('invalid input is rejected before any API call', async () => {
  const client = fakeClient()
  const mcp = await connect(client)
  for (const args of [
    { agent: '../etc', task: 'x' },
    { agent: 'Planner', task: 'x' },
    { agent: 'planner', task: '' },
    { agent: 'planner', task: '   ' },
    { agent: 'planner', task: 'x'.repeat(10_001) },
    { agent: 'planner' },
  ]) {
    const result = await mcp.callTool({ name: 'run_agent', arguments: args }).catch(() => ({ isError: true }))
    assert.equal(result.isError, true, JSON.stringify(args).slice(0, 60))
  }
  assert.equal(client.calls.length, 0)
})

test('an aborted request cancels the underlying run request', async () => {
  let seen: AbortSignal | undefined
  const mcp = await connect(fakeClient({
    startRun: async (_a, _t, options) => {
      seen = options?.signal
      return baseRun
    },
  }))
  await mcp.callTool({ name: 'run_agent', arguments: { agent: 'planner', task: 'x' } })
  assert.ok(seen instanceof AbortSignal)
})

test('run_agents appears only for a client that can run batches, and returns one block per agent', async () => {
  const batch = {
    id: 'b1', createdAt: 1, status: 'partial' as const,
    items: [
      { agent: 'planner', task: 't', runId: 'r1', status: 'succeeded' as const, result: 'plan text' },
      { agent: 'architect', task: 't', runId: 'r2', status: 'failed' as const, error: 'broke' },
    ],
  }
  const calls: unknown[][] = []
  const batchClient = {
    ...fakeClient(),
    startBatch: async (...args: unknown[]) => (calls.push(args), batch),
    getBatch: async () => batch,
    cancelBatch: async () => batch,
    streamBatchEvents: async function* () {},
    startBatchItems: async () => batch,
    getBatchBoard: async () => [],
    getBatchChanges: async () => [],
  }

  const plain = await connect(fakeClient())
  assert.deepEqual((await plain.listTools()).tools.map((t) => t.name).sort(), ['list_agents', 'run_agent'])

  const mcp = await connect(batchClient)
  assert.ok((await mcp.listTools()).tools.some((t) => t.name === 'run_agents'))
  const result = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner', 'architect'], task: 'look' } })
  assert.equal((result as { isError?: boolean }).isError, true, 'a partial batch is reported as an error')
  assert.match(textOf(result), /## planner \(succeeded\)\nplan text/)
  assert.match(textOf(result), /## architect \(failed\)\nbroke/)
  assert.deepEqual(calls[0].slice(0, 2), [['planner', 'architect'], 'look'])

  const tooMany = await mcp.callTool({ name: 'run_agents', arguments: { agents: Array.from({ length: 9 }, (_, i) => `a-${i}`), task: 'x' } }).catch((e) => e)
  assert.ok(tooMany instanceof Error || (tooMany as { isError?: boolean }).isError === true)
})

test('run_agents takes a different task per agent, a shared goal and talk, and shows the board', async () => {
  const batch = { id: 'b2', createdAt: 1, status: 'succeeded' as const, items: [{ agent: 'planner', task: 't', runId: 'r1', status: 'succeeded' as const, result: 'done' }] }
  const calls: unknown[][] = []
  const batchClient = {
    ...fakeClient(),
    startBatch: async () => batch,
    startBatchItems: async (...args: unknown[]) => (calls.push(args), batch),
    getBatch: async () => batch,
    cancelBatch: async () => batch,
    streamBatchEvents: async function* () {},
    getBatchBoard: async () => [{ seq: 1, agent: 'planner', text: 'api is v2', at: 1 }],
    getBatchChanges: async () => [{ path: 'src/a.ts', agent: 'planner', kind: 'edit' as const, at: 1 }],
  }
  const mcp = await connect(batchClient)
  const result = await mcp.callTool({ name: 'run_agents', arguments: { items: [{ agent: 'planner', task: 'one' }, { agent: 'architect', task: 'two' }], goal: 'G', talk: true } })
  assert.equal((result as { isError?: boolean }).isError, undefined)
  assert.deepEqual(calls[0][0], [{ agent: 'planner', task: 'one' }, { agent: 'architect', task: 'two' }])
  assert.match(JSON.stringify(calls[0][1]), /"goal":"G"/)
  assert.match(textOf(result), /## Board/)
  assert.match(textOf(result), /"agent":"planner","text":"api is v2"/)

  const neither = await mcp.callTool({ name: 'run_agents', arguments: { talk: true } })
  assert.equal((neither as { isError?: boolean }).isError, true)
  const both = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner'], task: 'x', items: [{ agent: 'planner', task: 'y' }] } })
  assert.equal((both as { isError?: boolean }).isError, true)
  const tooManyTalking = await mcp.callTool({ name: 'run_agents', arguments: { items: Array.from({ length: 6 }, (_, i) => ({ agent: `a-${i}`, task: 't' })), talk: true } })
  assert.equal((tooManyTalking as { isError?: boolean }).isError, true)
})

test('run_agents still returns the answers when the board cannot be read', async () => {
  const batch = { id: 'b3', createdAt: 1, status: 'succeeded' as const, items: [{ agent: 'planner', task: 't', runId: 'r1', status: 'succeeded' as const, result: 'done' }] }
  const failingBoardClient = {
    ...fakeClient(),
    startBatch: async () => batch,
    startBatchItems: async () => batch,
    getBatch: async () => batch,
    cancelBatch: async () => batch,
    streamBatchEvents: async function* () {},
    getBatchBoard: async () => { throw new Error('gone') },
    getBatchChanges: async () => [],
  }
  const mcp = await connect(failingBoardClient)
  const result = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner'], task: 'x', talk: true } })
  assert.equal((result as { isError?: boolean }).isError, undefined)
  assert.match(textOf(result), /## planner \(succeeded\)\ndone/)
  assert.match(textOf(result), /## Board\n\(unavailable\)/)
})

test('run_agents with write passes it on, needs talk, and lists the changed files', async () => {
  const batch = { id: 'b4', createdAt: 1, status: 'succeeded' as const, items: [{ agent: 'planner', task: 't', runId: 'r1', status: 'succeeded' as const, result: 'done' }] }
  const calls: unknown[][] = []
  const writingClient = {
    ...fakeClient(),
    startBatch: async (...args: unknown[]) => (calls.push(args), batch),
    startBatchItems: async () => batch,
    getBatch: async () => batch,
    cancelBatch: async () => batch,
    streamBatchEvents: async function* () {},
    getBatchBoard: async () => [],
    getBatchChanges: async () => [{ path: 'src/a.ts', agent: 'planner', kind: 'edit' as const, at: 1 }],
  }
  const mcp = await connect(writingClient)
  const result = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner'], task: 'x', talk: true, write: true } })
  assert.match(JSON.stringify(calls[0][2]), /"write":true/)
  assert.match(textOf(result), /## Changed files\nsrc\/a\.ts \(planner, edit\)/)
  const alone = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner'], task: 'x', write: true } })
  assert.equal((alone as { isError?: boolean }).isError, true)
})

test('run_agents with merge passes it on and shows the merged report first', async () => {
  const batch = {
    id: 'b5', createdAt: 1, status: 'succeeded' as const,
    items: [{ agent: 'planner', task: 't', runId: 'r1', status: 'succeeded' as const, result: 'plan text' }],
    summary: { agent: 'project-manager', status: 'succeeded' as const, runId: 'r9', result: 'ONE REPORT' },
  }
  const calls: unknown[][] = []
  const mergeClient = {
    ...fakeClient(),
    startBatch: async (...args: unknown[]) => (calls.push(args), batch),
    startBatchItems: async () => batch,
    getBatch: async () => batch,
    cancelBatch: async () => batch,
    streamBatchEvents: async function* () {},
    getBatchBoard: async () => [],
    getBatchChanges: async () => [],
  }
  const mcp = await connect(mergeClient)
  const result = await mcp.callTool({ name: 'run_agents', arguments: { agents: ['planner'], task: 'x', merge: 'project-manager' } })
  assert.match(JSON.stringify(calls[0][2]), /"merge":"project-manager"/)
  const body = textOf(result)
  assert.ok(body.indexOf('## Summary') < body.indexOf('## planner'), 'the report comes before the single answers')
  assert.match(body, /## Summary \(project-manager, succeeded\)\nONE REPORT/)
})
