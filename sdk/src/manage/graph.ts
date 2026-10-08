import { isBuiltinSubagent, isRiskyTool, MAX_DELEGATES } from '../generator/spec.ts'
import { BUILTIN_AGENTS, UNAVAILABLE_BUILTINS } from '../registry/builtin-agents.ts'
import type { Route } from '../server/router.ts'
import type { ItemStore } from './items.ts'

/** What the graph needs to know about one agent file. */
export interface GraphAgent {
  readonly name: string
  readonly description: string
  readonly delegates?: readonly string[]
  /** Undefined means the file declares no tools, which grants all of them. */
  readonly tools?: readonly string[]
  readonly skills?: readonly string[]
}

/** One of Claude Code's own subagents. Only `available` ones can be called from here. */
export interface GraphBuiltin {
  readonly name: string
  readonly description: string
  readonly available: boolean
  readonly note?: string
}

export interface GraphSkill {
  readonly name: string
  readonly description: string
}

/** A slash command and the agents it names. */
export interface GraphCommand {
  readonly name: string
  readonly description: string
  readonly agents: readonly string[]
}

export interface GraphOptions {
  readonly builtins?: readonly GraphBuiltin[]
  readonly skills?: readonly GraphSkill[]
  /** Draw the skills that agents have been given as nodes. */
  readonly showSkills?: boolean
}

export type NodeKind = 'agent' | 'command' | 'builtin' | 'unavailable' | 'skill'

/** orchestrator: calls agents; subagent: called by an orchestrator or a command; agent: neither; command and skill: their own kinds. */
export type AgentRole = 'orchestrator' | 'subagent' | 'agent' | 'command' | 'skill'

export interface GraphNode {
  readonly id: string
  readonly kind: NodeKind
  readonly description: string
  readonly role: AgentRole
  readonly tools: readonly string[]
  readonly risky: boolean
  /** Skills given to this agent (agents only). */
  readonly skills: readonly string[]
  /** What this node calls: agents, for an orchestrator or a command. An agent's skills are in `skills`. */
  readonly delegates: readonly string[]
  /** Agents and commands that call this one. */
  readonly delegatedBy: readonly string[]
  /** Agents (and built-ins) this agent could be given as subagents right now. */
  readonly candidates: readonly string[]
  /** Why an agent cannot be given subagents, when that is the case. */
  readonly blockedReason?: string
}

export interface GraphEdge {
  readonly from: string
  readonly to: string
}

export interface AgentGraph {
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  /** Delegates and skills named in a file that do not exist. */
  readonly missing: readonly GraphEdge[]
  /** Every skill in skills/, for the page to offer when giving skills. */
  readonly skills: readonly GraphSkill[]
}

const SKILL_PREFIX = 'skill:'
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

const NO_SUBAGENTS: Pick<GraphNode, 'tools' | 'risky' | 'skills' | 'delegates' | 'candidates'> = { tools: [], risky: false, skills: [], delegates: [], candidates: [] }

/** Whether `agent` may be given subagents now, and which. A called agent stays a leaf; delegation goes one level deep. */
function subagentChoices(agent: string, delegates: readonly string[], callers: readonly string[], pool: readonly string[]): Pick<GraphNode, 'candidates' | 'blockedReason'> {
  if (callers.length > 0) return { candidates: [], blockedReason: `${callers.join(', ')} bu ajanı çağırdığı için alt ajan ekleyemez (tek seviye)` }
  if (delegates.length >= MAX_DELEGATES) return { candidates: [], blockedReason: `Bir orkestratör en çok ${MAX_DELEGATES} alt ajan çağırabilir` }
  return { candidates: pool.filter((name) => name !== agent && !delegates.includes(name)) }
}

/** Turns agents, built-ins, commands and skills into nodes and "calls" edges. Never mutates its input. */
export function buildAgentGraph(agents: readonly GraphAgent[], commands: readonly GraphCommand[] = [], options: GraphOptions = {}): AgentGraph {
  const { builtins = [], skills: catalog = [], showSkills = false } = options
  const agentNames = new Set(agents.map((agent) => agent.name))
  // A file agent with a built-in's name takes its place, so no id is ever drawn twice.
  const shown = builtins.filter((builtin) => !agentNames.has(builtin.name))
  const callable = new Set(shown.filter((builtin) => builtin.available).map((builtin) => builtin.name))
  const skillNames = new Set(catalog.map((skill) => skill.name))

  const wanted = agents.flatMap((agent) =>
    unique(agent.delegates ?? [])
      .filter((to) => to !== agent.name)
      .map((to): GraphEdge => ({ from: agent.name, to })),
  )
  const delegateEdges = wanted.filter((edge) => agentNames.has(edge.to) || callable.has(edge.to))

  const commandNodes = commands
    .map((command) => ({ command, targets: unique(command.agents).filter((to) => agentNames.has(to)) }))
    .filter(({ targets }) => targets.length > 0)
  const commandEdges = commandNodes.flatMap(({ command, targets }) => targets.map((to): GraphEdge => ({ from: `/${command.name}`, to })))

  const given = showSkills ? agents.flatMap((agent) => unique(agent.skills ?? []).map((skill): GraphEdge => ({ from: agent.name, to: `${SKILL_PREFIX}${skill}` }))) : []
  const skillEdges = given.filter((edge) => skillNames.has(edge.to.slice(SKILL_PREFIX.length)))
  const edges = [...delegateEdges, ...commandEdges, ...skillEdges]
  const missing = [...wanted.filter((edge) => !delegateEdges.includes(edge)), ...given.filter((edge) => !skillEdges.includes(edge))]

  const callersOf = (id: string): string[] => edges.filter((edge) => edge.to === id).map((edge) => edge.from)
  // Leaf means no delegates in the file at all, the same test lint and the registry apply.
  const leafAgents = agents.filter((agent) => (agent.delegates ?? []).length === 0).map((agent) => agent.name)
  const pool = unique([...leafAgents, ...callable])

  const agentNodes = agents.map((agent): GraphNode => {
    const delegates = delegateEdges.filter((edge) => edge.from === agent.name).map((edge) => edge.to)
    const delegatedBy = callersOf(agent.name)
    const tools = agent.tools ?? []
    return {
      id: agent.name,
      kind: 'agent',
      description: agent.description,
      role: roleOf(delegates, delegatedBy),
      tools,
      risky: agent.tools === undefined || tools.some(isRiskyTool),
      skills: unique(agent.skills ?? []),
      delegates,
      delegatedBy,
      ...subagentChoices(agent.name, delegates, delegatedBy.filter((id) => agentNames.has(id)), pool),
    }
  })
  const builtinNodes = shown.map((builtin): GraphNode => {
    const delegatedBy = builtin.available ? callersOf(builtin.name) : []
    return {
      id: builtin.name,
      kind: builtin.available ? 'builtin' : 'unavailable',
      description: builtin.note ? `${builtin.description} ${builtin.note}` : builtin.description,
      role: roleOf([], delegatedBy),
      ...NO_SUBAGENTS,
      delegatedBy,
    }
  })
  const commandGraphNodes = commandNodes.map(({ command, targets }): GraphNode => ({
    id: `/${command.name}`,
    kind: 'command',
    description: command.description,
    role: 'command',
    ...NO_SUBAGENTS,
    delegates: targets,
    delegatedBy: [],
  }))
  const skillNodes = catalog
    .filter((skill) => skillEdges.some((edge) => edge.to === `${SKILL_PREFIX}${skill.name}`))
    .map((skill): GraphNode => ({
      id: `${SKILL_PREFIX}${skill.name}`,
      kind: 'skill',
      description: skill.description,
      role: 'skill',
      ...NO_SUBAGENTS,
      delegatedBy: callersOf(`${SKILL_PREFIX}${skill.name}`),
    }))
  return { nodes: [...agentNodes, ...builtinNodes, ...commandGraphNodes, ...skillNodes], edges, missing, skills: catalog }
}

const readCommands = (store: ItemStore, agentNames: readonly string[]): readonly GraphCommand[] =>
  store.existing('command').flatMap(({ name, description }): GraphCommand[] => {
    try {
      return [{ name, description, agents: commandReferences(store.read('command', name), agentNames) }]
    } catch {
      return [] // an unreadable command is simply not drawn
    }
  })

const BUILTINS: readonly GraphBuiltin[] = [
  ...BUILTIN_AGENTS.filter((spec) => isBuiltinSubagent(spec.name)).map((spec): GraphBuiltin => ({ name: spec.name, description: spec.description, available: true })),
  ...UNAVAILABLE_BUILTINS.map((item): GraphBuiltin => ({ name: item.name, description: 'Claude Code yerleşik ajanı.', available: false, note: item.reason })),
]

/** GET /api/graph/agents. `?commands=1` adds the commands that name an agent, `?skills=1` the skills agents were given. */
export function graphRoutes(store: ItemStore): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/graph\/agents$/,
      handler: ({ req }) => {
        const params = new URL(req.url ?? '/', 'http://localhost').searchParams
        const items = store.list()
        const summaries = new Map(items.filter((item) => item.kind === 'agent').map((item) => [item.name, item]))
        // No declared tools means all tools (the same rule as risk.ts), so an empty list is "undeclared".
        const declared = (name: string): readonly string[] | undefined => (summaries.get(name)?.tools?.length ? summaries.get(name)?.tools : undefined)
        const agents = store.existing('agent').map((agent): GraphAgent => ({ ...agent, tools: declared(agent.name), skills: summaries.get(agent.name)?.skills }))
        const skills = items.filter((item) => item.kind === 'skill').map(({ name, description }): GraphSkill => ({ name, description }))
        const commands = params.get('commands') === '1' ? readCommands(store, agents.map((agent) => agent.name)) : []
        return { status: 200, data: buildAgentGraph(agents, commands, { builtins: BUILTINS, skills, showSkills: params.get('skills') === '1' }) }
      },
    },
  ]
}
