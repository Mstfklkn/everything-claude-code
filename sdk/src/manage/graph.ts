import { isRiskyTool } from '../generator/spec.ts'
import type { Route } from '../server/router.ts'
import type { ItemStore } from './items.ts'

/** What the graph needs to know about one agent file. */
export interface GraphAgent {
  readonly name: string
  readonly description: string
  readonly delegates?: readonly string[]
  /** Undefined means the file declares no tools, which grants all of them. */
  readonly tools?: readonly string[]
}

export type AgentRole = 'orchestrator' | 'subagent' | 'agent'

export interface GraphNode {
  readonly id: string
  readonly description: string
  readonly role: AgentRole
  readonly tools: readonly string[]
  readonly risky: boolean
  /** Agents this one calls (only ones that exist). */
  readonly delegates: readonly string[]
  /** Agents that call this one. */
  readonly delegatedBy: readonly string[]
}

export interface GraphEdge {
  readonly from: string
  readonly to: string
}

export interface AgentGraph {
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  /** Delegates named in a file that have no agent file. */
  readonly missing: readonly GraphEdge[]
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

function roleOf(delegates: readonly string[], delegatedBy: readonly string[]): AgentRole {
  if (delegates.length > 0) return 'orchestrator'
  return delegatedBy.length > 0 ? 'subagent' : 'agent'
}

/** Turns the agent files into nodes and "calls" edges. Never mutates its input. */
export function buildAgentGraph(agents: readonly GraphAgent[]): AgentGraph {
  const names = new Set(agents.map((agent) => agent.name))
  const wanted = agents.flatMap((agent) =>
    unique(agent.delegates ?? [])
      .filter((to) => to !== agent.name)
      .map((to): GraphEdge => ({ from: agent.name, to })),
  )
  const edges = wanted.filter((edge) => names.has(edge.to))
  const missing = wanted.filter((edge) => !names.has(edge.to))

  const nodes = agents.map((agent): GraphNode => {
    const delegates = edges.filter((edge) => edge.from === agent.name).map((edge) => edge.to)
    const delegatedBy = edges.filter((edge) => edge.to === agent.name).map((edge) => edge.from)
    const tools = agent.tools ?? []
    return {
      id: agent.name,
      description: agent.description,
      role: roleOf(delegates, delegatedBy),
      tools,
      risky: agent.tools === undefined || tools.some(isRiskyTool),
      delegates,
      delegatedBy,
    }
  })
  return { nodes, edges, missing }
}

/** GET /api/graph/agents: the agent and subagent structure of agents/. */
export function graphRoutes(store: ItemStore): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/graph\/agents$/,
      handler: () => {
        const tools = new Map(store.list().filter((item) => item.kind === 'agent').map((item) => [item.name, item.tools]))
        // No declared tools means all tools (the same rule as risk.ts), so an empty list is "undeclared".
        const declared = (name: string): readonly string[] | undefined => (tools.get(name)?.length ? tools.get(name) : undefined)
        const agents = store.existing('agent').map((agent): GraphAgent => ({ ...agent, tools: declared(agent.name) }))
        return { status: 200, data: buildAgentGraph(agents) }
      },
    },
  ]
}
