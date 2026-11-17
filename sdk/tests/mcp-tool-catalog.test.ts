import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { MCP_TOOLS } from '../src/mcp/tool-catalog.ts'
import { createMcpServer } from '../src/mcp/server.ts'
import { createGraphReader } from '../src/manage/graphify/reader.ts'
import type { AgentClient, BatchClient, ConnectorClient, ModelClient } from '../src/client/client.ts'

const client = {
  listAgents: async () => [],
  startRun: async () => {
    throw new Error('not used')
  },
  startBatch: async () => {
    throw new Error('not used')
  },
  listRuns: async () => [],
  getRun: async () => {
    throw new Error('not used')
  },
  cancelRun: async () => {
    throw new Error('not used')
  },
  streamEvents: async function* () {},
  listModels: async () => [],
  listConnectors: async () => [],
  callConnector: async () => ({ text: '', citations: [] }),
} as unknown as AgentClient & BatchClient & ModelClient & ConnectorClient

test('the catalog the panel shows is exactly the tools the bridge registers', async () => {
  const server = createMcpServer(client, createGraphReader(fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))))
  const mcp = new Client({ name: 'test', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), mcp.connect(b)])
  const registered = (await mcp.listTools()).tools.map((tool) => tool.name).sort()
  assert.deepEqual(MCP_TOOLS.map((tool) => tool.name).sort(), registered)
})

test('every catalog entry says what it does and whether it spends model usage', () => {
  for (const tool of MCP_TOOLS) {
    assert.ok(tool.summary.length > 10, tool.name)
    assert.ok(['free', 'model', 'service'].includes(tool.cost), tool.name)
  }
  assert.ok(MCP_TOOLS.filter((tool) => tool.group === 'graphify').every((tool) => tool.cost === 'free'))
  assert.ok(MCP_TOOLS.filter((tool) => tool.group === 'connectors' && tool.name === 'connector_call').every((tool) => tool.cost === 'service'))
})
