import type { AgentRunOptions } from '../config/defaults.ts'

export interface AgentSpec {
  readonly name: string
  readonly description: string
  readonly buildPrompt: (task: string) => string
  /** Server-side options. Clients can never override these. */
  readonly overrides: Partial<AgentRunOptions>
}

export interface AgentRegistry {
  get(name: string): AgentSpec | undefined
  list(): readonly AgentSpec[]
}

// 'Agent' is the tool that delegates to subagents loaded from agents/*.md.
const READ_ONLY_TOOLS: readonly string[] = ['Agent', 'Read', 'Grep', 'Glob']

const DEFAULT_SPECS: readonly AgentSpec[] = [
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
export function createRegistry(specs: readonly AgentSpec[] = DEFAULT_SPECS): AgentRegistry {
  const byName = new Map(specs.map((spec) => [spec.name, spec]))
  return {
    get: (name) => byName.get(name),
    list: () => specs,
  }
}
