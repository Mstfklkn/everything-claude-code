import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AgentClient } from '../client/client.ts'
import { RUN_AGENT_DESCRIPTION, listAgents, runAgent, runAgentShape } from './tools.ts'

/** MCP server that exposes the local agent API as two tools: list_agents and run_agent. */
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

  return server
}
