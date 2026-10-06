import path from 'node:path'
import { query, type Options } from '@anthropic-ai/claude-agent-sdk'

import { DEFAULT_OPTIONS, type AgentRunOptions } from '../config/defaults.ts'
import { createPathGuard } from '../hooks/path-guard.ts'
import { loadAgentDefinitions } from '../subagents/load-md.ts'
import { summarizeMessage, type AgentMessage } from './messages.ts'

export interface RunInput {
  readonly prompt: string
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const AGENTS_DIR = path.join(REPO_ROOT, 'agents')

export function validateRunInput(input: unknown): RunInput {
  if (typeof input !== 'object' || input === null) {
    throw new Error('Run input must be an object')
  }
  const { prompt } = input as { prompt?: unknown }
  if (typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error('Run input "prompt" must be a non-empty string')
  }
  return { prompt }
}

/** Tools that must never be reachable, even if a spec or a subagent asks for them. */
const DENIED_TOOLS = ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch']

/** Variables the agent process must not inherit. */
const WITHHELD_ENV = ['AGENT_API_TOKEN']

function agentEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !WITHHELD_ENV.includes(entry[0]),
    ),
  )
}

function selectSubagents(names: readonly string[]) {
  const available = loadAgentDefinitions(AGENTS_DIR)
  return Object.fromEntries(
    names.map((name) => {
      const definition = available[name]
      if (!definition) throw new Error(`Unknown subagent: ${name}`)
      return [name, definition]
    }),
  )
}

/**
 * Merges overrides over the defaults. `tools` limits what the model can see
 * (allowedTools alone only auto-approves), and the run is isolated from
 * user/project settings, plugins and MCP servers.
 */
export function buildOptions(
  overrides: Partial<AgentRunOptions> = {},
  abortController?: AbortController,
): Options {
  const merged = { ...DEFAULT_OPTIONS, ...overrides }
  return {
    tools: [...merged.allowedTools],
    allowedTools: [...merged.allowedTools],
    disallowedTools: DENIED_TOOLS,
    permissionMode: merged.permissionMode,
    maxTurns: merged.maxTurns,
    maxBudgetUsd: merged.maxBudgetUsd,
    ...(merged.model && { model: merged.model }),
    ...(abortController && { abortController }),
    cwd: REPO_ROOT,
    env: agentEnv(),
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {},
    plugins: [],
    agents: selectSubagents(merged.subagents),
    hooks: {
      PreToolUse: [{ matcher: '.*', hooks: [createPathGuard(REPO_ROOT)] }],
    },
  }
}

export interface StreamAgentInput {
  readonly prompt: string
  readonly overrides?: Partial<AgentRunOptions>
  readonly signal?: AbortSignal
}

/** Runs one agent session and yields client-safe messages as they arrive. */
export async function* streamAgent(input: StreamAgentInput): AsyncGenerator<AgentMessage> {
  const { prompt } = validateRunInput(input)

  const controller = new AbortController()
  const abort = () => controller.abort()
  if (input.signal?.aborted) abort()
  input.signal?.addEventListener('abort', abort, { once: true })

  try {
    for await (const message of query({
      prompt,
      options: buildOptions(input.overrides, controller),
    })) {
      yield* summarizeMessage(message)
    }
  } finally {
    input.signal?.removeEventListener('abort', abort)
  }
}

/** Runs one agent session and returns the final result text. */
export async function runAgent(
  input: unknown,
  overrides: Partial<AgentRunOptions> = {},
): Promise<string> {
  const { prompt } = validateRunInput(input)

  try {
    for await (const message of streamAgent({ prompt, overrides })) {
      if (message.kind !== 'result') continue
      if (message.ok) return message.text
      throw new Error(message.text)
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Agent run failed: ${reason}`)
  }
  throw new Error('Agent finished without a result')
}
