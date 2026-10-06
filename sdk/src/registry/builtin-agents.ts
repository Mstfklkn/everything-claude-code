import type { AgentSpec } from './agents.ts'
import { READ_ONLY_TOOLS } from './agents.ts'

function builtin(name: string, subagentType: string, description: string, note: string): AgentSpec {
  return {
    name,
    description,
    group: 'builtin',
    note,
    buildPrompt: (task) => `Use the ${subagentType} subagent (subagent_type "${subagentType}") for this task: ${task}`,
    overrides: { allowedTools: READ_ONLY_TOOLS, subagents: [] },
  }
}

const SANDBOX = 'Runs read-only here: it can search and read this repository, nothing else.'

/** Claude Code's own subagents that are useful inside the read-only sandbox. */
export const BUILTIN_AGENTS: readonly AgentSpec[] = [
  builtin('builtin-explore', 'Explore', 'Claude Code built-in Explore agent: fast, read-only search across the repository.', SANDBOX),
  builtin('builtin-general-purpose', 'general-purpose', 'Claude Code built-in general-purpose agent for research and multi-step questions.', `${SANDBOX} Its shell, edit and web tools are not available.`),
  builtin('builtin-plan', 'Plan', 'Claude Code built-in Plan agent: designs an implementation plan.', SANDBOX),
]

export interface UnavailableAgent {
  readonly name: string
  readonly reason: string
}

/** Claude Code subagents that need tools the sandbox removes, so running them here would be pointless. */
export const UNAVAILABLE_BUILTINS: readonly UnavailableAgent[] = [
  { name: 'web-fetch', reason: 'It only fetches web pages, and web access is disabled in the sandbox.' },
  { name: 'claude-code-guide', reason: 'It answers from the web and the shell, both disabled in the sandbox.' },
  { name: 'statusline-setup', reason: 'It edits your Claude Code settings, which the read-only sandbox must never do.' },
]
