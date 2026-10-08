import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AgentClient, BatchClient } from '../client/client.ts'
import { RUN_AGENTS_DESCRIPTION, RUN_AGENT_DESCRIPTION, listAgents, runAgent, runAgentShape, runAgents, runAgentsShape } from './tools.ts'

const canRunBatches = (client: AgentClient): client is AgentClient & BatchClient => 'startBatch' in client

/** MCP server that exposes the local agent API: list_agents, run_agent and, when the client can start batches, run_agents. */
export function createMcpServer(client: AgentClient): McpServer {
  const server = new McpServer({ name: 'local-agents', version: '1.0.0' })

  server.registerTool(
    'list_agents',
    { description: 'Lists the agents available in the local agent API.' },
    () => listAgents(client),
  )
  server.registerTool(
    'run_agent',
    { description: RUN_AGENT_DESCRIPTION, inputSchema: runAgentShape },
    (input, extra) => runAgent(client, input, extra.signal),
  )

  if (canRunBatches(client)) {
    server.registerTool(
      'run_agents',
      { description: RUN_AGENTS_DESCRIPTION, inputSchema: runAgentsShape },
      (input, extra) => runAgents(client, input, extra.signal),
    )
  }

  return server
}
