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

/** orchestrator: calls agents; subagent: called by an orchestrator or a command; agent: neither; command: a slash command. */
export type AgentRole = 'orchestrator' | 'subagent' | 'agent' | 'command'

/** A slash command and the agents it names. */
export interface GraphCommand {
  readonly name: string
  readonly description: string
  readonly agents: readonly string[]
}

export interface GraphNode {
  readonly id: string
  readonly kind: 'agent' | 'command'
  readonly description: string
  readonly role: AgentRole
  readonly tools: readonly string[]
  readonly risky: boolean
  /** Agents this one calls (only ones that exist). For a command, the agents it names. */
  readonly delegates: readonly string[]
  /** Agents and commands that call this one. */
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

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The agents a command's text names explicitly: in bold, in backticks, as agents/<name>.md or as "<name> agent".
 * A bare word such as "architect" in prose does not count, so ordinary sentences do not invent links.
 */
export function commandReferences(text: string, agentNames: readonly string[]): readonly string[] {
  return agentNames.filter((name) => {
    const n = escapeRegExp(name)
    return new RegExp(`\\*\\*${n}\\*\\*|\`${n}\`|agents/${n}\\.md|(?<![\\w-])${n} (?:sub)?agent\\b`).test(text)
  })
}

/** Turns the agent files (and the commands that name them) into nodes and "calls" edges. Never mutates its input. */
export function buildAgentGraph(agents: readonly GraphAgent[], commands: readonly GraphCommand[] = []): AgentGraph {
  const names = new Set(agents.map((agent) => agent.name))
  const wanted = agents.flatMap((agent) =>
    unique(agent.delegates ?? [])
      .filter((to) => to !== agent.name)
      .map((to): GraphEdge => ({ from: agent.name, to })),
  )
  const agentEdges = wanted.filter((edge) => names.has(edge.to))
  const missing = wanted.filter((edge) => !names.has(edge.to))

  const commandNodes = commands
    .map((command) => ({ command, targets: unique(command.agents).filter((to) => names.has(to)) }))
    .filter(({ targets }) => targets.length > 0)
  const commandEdges = commandNodes.flatMap(({ command, targets }) => targets.map((to): GraphEdge => ({ from: `/${command.name}`, to })))
  const edges = [...agentEdges, ...commandEdges]

  const agentNodes = agents.map((agent): GraphNode => {
    const delegates = agentEdges.filter((edge) => edge.from === agent.name).map((edge) => edge.to)
    const delegatedBy = edges.filter((edge) => edge.to === agent.name).map((edge) => edge.from)
    const tools = agent.tools ?? []
    return {
      id: agent.name,
      kind: 'agent',
      description: agent.description,
      role: roleOf(delegates, delegatedBy),
      tools,
      risky: agent.tools === undefined || tools.some(isRiskyTool),
      delegates,
      delegatedBy,
    }
  })
  const slashNodes = commandNodes.map(({ command, targets }): GraphNode => ({
    id: `/${command.name}`,
    kind: 'command',
    description: command.description,
    role: 'command',
    tools: [],
    risky: false,
    delegates: targets,
    delegatedBy: [],
  }))
  return { nodes: [...agentNodes, ...slashNodes], edges, missing }
}

const readCommands = (store: ItemStore, agentNames: readonly string[]): readonly GraphCommand[] =>
  store.existing('command').flatMap(({ name, description }): GraphCommand[] => {
    try {
      return [{ name, description, agents: commandReferences(store.read('command', name), agentNames) }]
    } catch {
      return [] // an unreadable command is simply not drawn
    }
  })

/** GET /api/graph/agents: the agent and subagent structure of agents/. `?commands=1` adds the commands that name an agent. */
export function graphRoutes(store: ItemStore): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/graph\/agents$/,
      handler: ({ req }) => {
        const withCommands = new URL(req.url ?? '/', 'http://localhost').searchParams.get('commands') === '1'
        const tools = new Map(store.list().filter((item) => item.kind === 'agent').map((item) => [item.name, item.tools]))
        // No declared tools means all tools (the same rule as risk.ts), so an empty list is "undeclared".
        const declared = (name: string): readonly string[] | undefined => (tools.get(name)?.length ? tools.get(name) : undefined)
        const agents = store.existing('agent').map((agent): GraphAgent => ({ ...agent, tools: declared(agent.name) }))
        const commands = withCommands ? readCommands(store, agents.map((agent) => agent.name)) : []
        return { status: 200, data: buildAgentGraph(agents, commands) }
      },
    },
  ]
}
