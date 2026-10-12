import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { createModelCatalog } from '../src/config/model-catalog.ts'
import { createClient } from '../src/client/client.ts'
import { createMcpServer } from '../src/mcp/server.ts'
import { buildOptions } from '../src/lib/run-agent.ts'
import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createBatchService } from '../src/services/batch-service.ts'
import { createRunService, type AgentStream, type AgentStreamInput } from '../src/services/run-service.ts'
import { createApiServer } from '../src/server/server.ts'

const TOKEN = 'test-token-0123456789-abcdefghijklmnop'
const specs: AgentSpec[] = ['alpha', 'beta'].map((name) => ({ name, description: name, buildPrompt: (task) => `${name}:${task}`, overrides: { maxBudgetUsd: 1 } }))

const closers: (() => void)[] = []
after(() => closers.forEach((close) => close()))

function build() {
  const catalog = createModelCatalog({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'override-')), 'model-catalog.json') })
  catalog.add({ id: 'claude-added-1', label: 'Added' })
  const seen: AgentStreamInput[] = []
  const stream: AgentStream = async function* (input) {
    seen.push(input)
    yield { kind: 'result', ok: true, text: 'done' }
  }
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream, log: () => {}, maxConcurrent: 8, models: catalog })
  const batches = createBatchService({ runs })
  const server = createApiServer({ service: runs, registry: createRegistry(specs), token: TOKEN, log: () => {}, batches, models: catalog })
  closers.push(() => runs.shutdown())
  return { catalog, seen, runs, batches, server }
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(() => server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test('a run that names a catalog model sends it to the agent stream, for the agent and its subagents, and keeps it on the record', async () => {
  const { runs, seen } = build()
  const run = runs.start('alpha', 'hi', { model: 'claude-added-1' })
  assert.equal(run.model, 'claude-added-1')
  await runs.wait(run.id)
  assert.equal(seen[0].overrides.model, 'claude-added-1')
  assert.equal(seen[0].overrides.subagentModel, 'claude-added-1')
})

test('a run without a model leaves the agent on its own model', async () => {
  const { runs, seen } = build()
  await runs.wait(runs.start('alpha', 'hi').id)
  assert.equal(seen[0].overrides.model, undefined)
  assert.equal(seen[0].overrides.subagentModel, undefined)
})

test('a model that is not in the catalog is refused with 400 and nothing starts', () => {
  const { runs, seen } = build()
  for (const model of ['claude-unknown', 'inherit', 42, '', null]) assert.throws(() => runs.start('alpha', 'hi', { model }), { statusCode: 400 }, String(model))
  assert.equal(seen.length, 0)
})

test('a service without a catalog accepts no model at all', () => {
  const runs = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry(specs), stream: async function* () {}, log: () => {} })
  assert.throws(() => runs.start('alpha', 'hi', { model: 'opus' }), { statusCode: 400 })
})

test('batch items carry a model, and one bad model stops the whole batch before any run starts', async () => {
  const { batches, seen } = build()
  const done = await batches.wait(batches.start([{ agent: 'alpha', task: 'a', model: 'opus' }, { agent: 'beta', task: 'b' }]).id)
  assert.equal(done.status, 'succeeded')
  assert.deepEqual(seen.map((input) => input.overrides.model).sort(), ['opus', undefined].sort())
  seen.length = 0
  assert.throws(() => batches.start([{ agent: 'alpha', task: 'a' }, { agent: 'beta', task: 'b', model: 'claude-nope' }]), { statusCode: 400 })
  assert.equal(seen.length, 0)
})

test('the API reads model on a run and a batch, lists the catalog on GET /models and refuses unknown models', async () => {
  const { server, seen } = build()
  const base = await listen(server)
  const call = async (method: string, route: string, body?: unknown) => {
    const res = await fetch(base + route, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as { data?: unknown; error?: string } }
  }
  const models = await call('GET', '/models')
  assert.deepEqual((models.body.data as { id: string }[]).map((model) => model.id), ['sonnet', 'opus', 'haiku', 'fable', 'claude-added-1'])
  assert.equal((await call('POST', '/agents/alpha/runs', { task: 'x', wait: true, model: 'haiku' })).status, 200)
  assert.equal(seen.at(-1)?.overrides.model, 'haiku')
  assert.equal((await call('POST', '/agents/alpha/runs', { task: 'x', model: 'claude-nope' })).status, 400)
  assert.equal((await call('POST', '/batches', { agents: ['alpha', 'beta'], task: 't', wait: true, model: 'opus' })).status, 200)
  assert.equal((await call('POST', '/batches', { agents: ['alpha'], task: 't', model: 'claude-nope' })).status, 400)
  void request
})

test('the real options builder gives the subagents the override and otherwise leaves their own model', () => {
  const own = buildOptions({ subagents: ['planner'] }).agents?.planner.model
  assert.equal(buildOptions({ subagents: ['planner'], subagentModel: 'claude-added-1' }).agents?.planner.model, 'claude-added-1')
  assert.notEqual(own, 'claude-added-1')
})

test('the client sends the model and lists the catalog', async () => {
  const { server } = build()
  const client = createClient({ baseUrl: await listen(server), token: TOKEN })
  assert.ok((await client.listModels()).some((model) => model.id === 'claude-added-1'))
  assert.equal((await client.startRun('alpha', 'x', { wait: true, model: 'opus' })).model, 'opus')
})

test('the MCP bridge offers list_models, and run_agent passes the model through', async () => {
  const { server } = build()
  const client = createClient({ baseUrl: await listen(server), token: TOKEN })
  const mcp = new Client({ name: 'test', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([createMcpServer(client).connect(a), mcp.connect(b)])
  const text = (value: unknown) => (value as { content: { text: string }[] }).content[0].text
  assert.match(text(await mcp.callTool({ name: 'list_models', arguments: {} })), /claude-added-1: Added \[added\]/)
  assert.equal(text(await mcp.callTool({ name: 'run_agent', arguments: { agent: 'alpha', task: 'x', model: 'opus' } })), 'done')
  const refused = (await mcp.callTool({ name: 'run_agent', arguments: { agent: 'alpha', task: 'x', model: 'claude-nope' } })) as { isError?: boolean }
  assert.equal(refused.isError, true)
})
