import type { AgentRunOptions } from '../config/defaults.ts'

export interface AgentSpec {
  readonly name: string
  readonly description: string
  readonly buildPrompt: (task: string) => string
  /** Server-side options. Clients can never override these. */
  readonly overrides: Partial<AgentRunOptions>
  /** Where the agent comes from: a file in agents/, or one of Claude Code's own subagents. */
  readonly group?: 'repo' | 'builtin'
  /** Shown to people picking the agent, for example that it runs read-only here. */
  readonly note?: string
  /** How many run slots one run of this agent takes (default 1). An orchestrator takes one per helper. */
  readonly weight?: number
  /** For an orchestrator: the agents it calls in parallel. */
  readonly orchestrates?: readonly string[]
  /** Overrides the server's run timeout for this agent. */
  readonly timeoutMs?: number
}

export interface AgentRegistry {
  get(name: string): AgentSpec | undefined
  list(): readonly AgentSpec[]
}

// 'Agent' is the tool that delegates to subagents loaded from agents/*.md.
export const READ_ONLY_TOOLS: readonly string[] = ['Agent', 'Read', 'Grep', 'Glob']

/** Agents with a hand-written prompt. The disk registry reuses their prompts. */
export const CURATED_SPECS: readonly AgentSpec[] = [
  {
    name: 'planner',
    description: 'Creates a step-by-step implementation plan (read-only).',
    buildPrompt: (task) =>
      `Use the planner subagent to produce an implementation plan for: ${task}`,
    overrides: { allowedTools: READ_ONLY_TOOLS, subagents: ['planner'] },
  },
  {
    name: 'architect',
    description: 'Reviews a design question and recommends an architecture (read-only).',
    buildPrompt: (task) =>
      `Use the architect subagent to analyse this design question: ${task}`,
    overrides: { allowedTools: READ_ONLY_TOOLS, subagents: ['architect'] },
  },
]

/** Builds the allow-list of agents callable through the API. */
export function createRegistry(specs: readonly AgentSpec[] = CURATED_SPECS): AgentRegistry {
  const byName = new Map(specs.map((spec) => [spec.name, spec]))
  return {
    get: (name) => byName.get(name),
    list: () => specs,
  }
}
