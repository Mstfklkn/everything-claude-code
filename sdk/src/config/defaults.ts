import type { PermissionMode } from '@anthropic-ai/claude-agent-sdk'

export interface AgentRunOptions {
  /** Tools the model can use at all (also auto-approved). Anything else is unavailable. */
  readonly allowedTools: readonly string[]
  readonly permissionMode: PermissionMode
  readonly maxTurns: number
  /** Spend cap in USD for a single run. */
  readonly maxBudgetUsd: number
  /** Names of agents/*.md subagents the run may delegate to. */
  readonly subagents: readonly string[]
  readonly model?: string
  /** Makes the subagents loaded for the run use this model instead of their own. */
  readonly subagentModel?: string
}

/** Safe baseline: read-only tools, no auto-accepted edits, one subagent, capped spend. */
export const DEFAULT_OPTIONS: Readonly<AgentRunOptions> = Object.freeze({
  allowedTools: Object.freeze(['Read', 'Grep', 'Glob']) as readonly string[],
  permissionMode: 'default',
  maxTurns: 20,
  maxBudgetUsd: 1,
  subagents: Object.freeze(['planner']) as readonly string[],
})
