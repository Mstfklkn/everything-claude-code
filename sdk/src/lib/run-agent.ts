import path from 'node:path'
import { query, type AgentDefinition, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'

import { DEFAULT_OPTIONS, type AgentRunOptions } from '../config/defaults.ts'
import { createPathGuard } from '../hooks/path-guard.ts'
import type { BoardAccess } from '../services/board.ts'
import type { Collaboration } from '../services/collaboration.ts'
import type { FileAccess } from '../services/workspace.ts'
import { FILE_SERVER_NAME, FILE_TOOL_NAMES } from './file-tool-names.ts'
import { fileServer } from './file-tools.ts'
import { BOARD_SERVER_NAME, BOARD_TOOL_NAMES, boardServer } from './board-tools.ts'
import { loadAgentDefinition } from '../subagents/load-md.ts'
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
export const DENIED_TOOLS = ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch']

/**
 * Variables the agent process must not inherit: the API token and every service key (connectors keep theirs in a
 * variable that ends in _API_KEY). The agent's own model key stays.
 */
const isWithheld = (name: string): boolean => name === 'AGENT_API_TOKEN' || (name.endsWith('_API_KEY') && name !== 'ANTHROPIC_API_KEY')

function agentEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !isWithheld(entry[0])),
  )
}

export const SUBAGENT_TOOLS = ['Read', 'Grep', 'Glob']
export const SUBAGENT_MAX_TURNS = 50

/**
 * A subagent runs with at most the read-only tools, whatever its file declares:
 * never Agent (no further delegation), Bash, Write or an MCP tool. Keys that
 * widen permissions are dropped.
 */
export function clampSubagent(definition: AgentDefinition): AgentDefinition {
  const declared = (definition.tools ?? []).filter((tool) => SUBAGENT_TOOLS.includes(tool))
  return {
    description: definition.description,
    prompt: definition.prompt,
    tools: declared.length > 0 ? declared : [...SUBAGENT_TOOLS],
    ...(definition.model && { model: definition.model }),
    ...(definition.skills && { skills: definition.skills }),
    ...(definition.effort !== undefined && { effort: definition.effort }),
    maxTurns: Math.min(definition.maxTurns ?? SUBAGENT_MAX_TURNS, SUBAGENT_MAX_TURNS),
  }
}

/**
 * The requested subagents, each loaded from its own file. Other files are never read, so a broken draft elsewhere
 * in the directory cannot fail a run, and a file can only define the agent it is named after.
 */
export function selectSubagents(names: readonly string[], dir: string = AGENTS_DIR, model?: string) {
  return Object.fromEntries(names.map((name) => [name, { ...clampSubagent(loadAgentDefinition(dir, name)), ...(model && { model }) }]))
}

/**
 * Merges overrides over the defaults. `tools` limits what the model can see
 * (allowedTools alone only auto-approves), and the run is isolated from
 * user/project settings, plugins and MCP servers.
 */
export function buildOptions(
  overrides: Partial<AgentRunOptions> = {},
  abortController?: AbortController,
  collab: Collaboration = {},
): Options {
  const { board, files } = collab
  const merged = { ...DEFAULT_OPTIONS, ...overrides }
  const allowed = [...merged.allowedTools, ...(board ? BOARD_TOOL_NAMES : []), ...(files ? FILE_TOOL_NAMES : [])]
  return {
    tools: allowed,
    allowedTools: allowed,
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
    mcpServers: { ...(board && { [BOARD_SERVER_NAME]: boardServer(board) }), ...(files && { [FILE_SERVER_NAME]: fileServer(files) }) },
    plugins: [],
    agents: selectSubagents(merged.subagents, AGENTS_DIR, merged.subagentModel),
    hooks: {
      PreToolUse: [{ matcher: '.*', hooks: [createPathGuard(REPO_ROOT, undefined, files?.writeDirs)] }],
    },
  }
}

/** The part of the SDK's `query` this module needs; replaceable so runs can be replayed offline. */
export type QueryFn = (params: { prompt: string; options?: Options }) => AsyncIterable<SDKMessage>

export interface StreamDeps {
  readonly query?: QueryFn
}

export interface StreamAgentInput {
  readonly prompt: string
  readonly overrides?: Partial<AgentRunOptions>
  readonly signal?: AbortSignal
  /** The notice board of the batch this run belongs to, when it may talk to the other runs. */
  readonly board?: BoardAccess
  /** Set when the run may change files (see the workspace). */
  readonly files?: FileAccess
}

/** Runs one agent session and yields client-safe messages as they arrive. */
export async function* streamAgent(
  input: StreamAgentInput,
  deps: StreamDeps = {},
): AsyncGenerator<AgentMessage> {
  const { prompt } = validateRunInput(input)

  const controller = new AbortController()
  const abort = () => controller.abort()
  if (input.signal?.aborted) abort()
  input.signal?.addEventListener('abort', abort, { once: true })

  try {
    const run = deps.query ?? query
    for await (const message of run({
      prompt,
      options: buildOptions(input.overrides, controller, { board: input.board, files: input.files }),
    })) {
      yield* summarizeMessage(message)
    }
  } finally {
    input.signal?.removeEventListener('abort', abort)
  }
}

/** Like runAgent, but ends the session when `timeoutMs` passes, so a hung model call cannot block its caller for ever. */
export async function runAgentWithTimeout(prompt: string, overrides: Partial<AgentRunOptions>, timeoutMs: number): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    for await (const message of streamAgent({ prompt, overrides, signal: controller.signal })) {
      if (message.kind !== 'result') continue
      if (message.ok) return message.text
      throw new Error(message.text)
    }
  } catch (error) {
    throw new Error(`Agent run failed: ${controller.signal.aborted ? `no answer within ${timeoutMs / 1000} seconds` : error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
  throw new Error(controller.signal.aborted ? `Agent run failed: no answer within ${timeoutMs / 1000} seconds` : 'Agent finished without a result')
}

/** Runs one agent session and returns the final result text. */
export async function runAgent(
  input: unknown,
  overrides: Partial<AgentRunOptions> = {},
  deps: StreamDeps = {},
): Promise<string> {
  const { prompt } = validateRunInput(input)

  try {
    for await (const message of streamAgent({ prompt, overrides }, deps)) {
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
