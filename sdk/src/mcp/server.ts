import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AgentClient, BatchClient, ConnectorClient, ModelClient } from '../client/client.ts'
import { CONNECTOR_CALL_DESCRIPTION, CONNECTOR_LIST_DESCRIPTION, connectorCall, connectorCallShape, connectorList } from './connector-tools.ts'
import type { GraphReader } from '../manage/graphify/reader.ts'
import {
  GRAPHIFY_LIST_DESCRIPTION,
  GRAPHIFY_NODE_DESCRIPTION,
  GRAPHIFY_PATH_DESCRIPTION,
  GRAPHIFY_REPORT_DESCRIPTION,
  GRAPHIFY_SEARCH_DESCRIPTION,
  graphifyList,
  graphifyNode,
  graphifyNodeShape,
  graphifyPath,
  graphifyPathShape,
  graphifyReport,
  graphifyReportShape,
  graphifySearch,
  graphifySearchShape,
} from './graphify-tools.ts'
import { LIST_MODELS_DESCRIPTION, RUN_AGENTS_DESCRIPTION, RUN_AGENT_DESCRIPTION, listAgents, listModels, runAgent, runAgentShape, runAgents, runAgentsShape } from './tools.ts'

const canRunBatches = (client: AgentClient): client is AgentClient & BatchClient => 'startBatch' in client
const canUseConnectors = (client: AgentClient): client is AgentClient & ConnectorClient => 'callConnector' in client
const canListModels = (client: AgentClient): client is AgentClient & ModelClient => 'listModels' in client

function registerGraphifyTools(server: McpServer, reader: GraphReader): void {
  server.registerTool('graphify_list', { description: GRAPHIFY_LIST_DESCRIPTION }, () => graphifyList(reader))
  server.registerTool('graphify_search', { description: GRAPHIFY_SEARCH_DESCRIPTION, inputSchema: graphifySearchShape }, (input) => graphifySearch(reader, input))
  server.registerTool('graphify_node', { description: GRAPHIFY_NODE_DESCRIPTION, inputSchema: graphifyNodeShape }, (input) => graphifyNode(reader, input))
  server.registerTool('graphify_path', { description: GRAPHIFY_PATH_DESCRIPTION, inputSchema: graphifyPathShape }, (input) => graphifyPath(reader, input))
  server.registerTool('graphify_report', { description: GRAPHIFY_REPORT_DESCRIPTION, inputSchema: graphifyReportShape }, (input) => graphifyReport(reader, input))
}

/**
 * MCP server that exposes the local agent API: list_agents, run_agent and, when the client can start batches, run_agents.
 * With a graph reader it also exposes the read-only graphify_* tools.
 */
export function createMcpServer(client: AgentClient, graphs?: GraphReader): McpServer {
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

  if (canListModels(client)) {
    server.registerTool('list_models', { description: LIST_MODELS_DESCRIPTION }, () => listModels(client))
  }

  if (canUseConnectors(client)) {
    server.registerTool('connector_list', { description: CONNECTOR_LIST_DESCRIPTION }, () => connectorList(client))
    server.registerTool('connector_call', { description: CONNECTOR_CALL_DESCRIPTION, inputSchema: connectorCallShape }, (input, extra) => connectorCall(client, input, extra.signal))
  }

  if (graphs) registerGraphifyTools(server, graphs)

  return server
}
