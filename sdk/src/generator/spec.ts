import {
  LIMITS,
  checkedName,
  list,
  oneOf,
  singleLine,
  NAME_PATTERN,
  toolList,
  type Raw,
  type Result,
} from './fields.ts'

export const KNOWN_TOOLS: readonly string[] = [
  'Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash', 'NotebookEdit', 'WebFetch', 'WebSearch',
]

/** Tools that change files, run commands or reach the network. They need an explicit opt-in. */
export const RISKY_TOOLS: readonly string[] = ['Write', 'Edit', 'Bash', 'NotebookEdit', 'WebFetch', 'WebSearch']

export const TOOL_PRESETS = {
  'read-only': ['Read', 'Grep', 'Glob'],
  edit: ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
  full: ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
} as const

export type ToolPreset = keyof typeof TOOL_PRESETS

const MCP_TOOL = /^mcp__[A-Za-z0-9_-]+(__[A-Za-z0-9_*-]+)?$/

/** A built-in tool, or an MCP tool such as `mcp__server__tool`. A `(pattern)` suffix is ignored. */
export const isKnownTool = (tool: string): boolean => {
  const base = tool.replace(/\(.*$/, '')
  return KNOWN_TOOLS.includes(base) || MCP_TOOL.test(base)
}

/** Risky tools plus every MCP tool, whose reach this tool cannot judge. A `(pattern)` suffix is ignored. */
export const isRiskyTool = (tool: string): boolean => {
  const base = tool.replace(/\(.*$/, '')
  return RISKY_TOOLS.includes(base) || MCP_TOOL.test(base)
}

export const MODELS: readonly string[] = ['sonnet', 'opus', 'haiku', 'fable', 'inherit']
/** `claude-...` ids, including suffixes such as `[1m]`. */
export const FULL_MODEL_ID = /^claude-[A-Za-z0-9][A-Za-z0-9._-]*(\[[a-z0-9]+\])?$/
export const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const MAX_TURNS_LIMIT = 200
/** Most agents one orchestrator may call. */
export const MAX_DELEGATES = 6

/**
 * Claude Code's own subagents an orchestrator may call without an agents/ file, by panel name and real subagent type.
 * They are always leaves: they cannot call subagents themselves.
 */
export const BUILTIN_SUBAGENTS: Readonly<Record<string, string>> = Object.freeze({
  'builtin-explore': 'Explore',
  'builtin-general-purpose': 'general-purpose',
  'builtin-plan': 'Plan',
})

export const isBuiltinSubagent = (name: string): boolean => Object.hasOwn(BUILTIN_SUBAGENTS, name)

/** An agent file may not take a built-in's panel name (builtin-*) or its real subagent type, or it would shadow it. */
export const isReservedAgentName = (name: string): boolean =>
  name.startsWith('builtin-') || Object.values(BUILTIN_SUBAGENTS).some((type) => type === name)

/** A model alias or a full `claude-*` model id. */
export const isValidModel = (model: string): boolean => MODELS.includes(model) || FULL_MODEL_ID.test(model)

/** An optional model field: an alias or a full id; `fallback` when absent. */
export function checkedModel(raw: Raw, fallback: string | undefined, errors: string[]): string | undefined {
  const value = raw.model ?? fallback
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !isValidModel(value)) {
    errors.push(`model must be one of: ${MODELS.join(', ')}, or a full claude-* model id`)
    return fallback
  }
  return value
}
export const COLORS: readonly string[] = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan']

export interface AgentSpec {
  readonly name: string
  readonly description: string
  readonly role: string
  readonly responsibilities: readonly string[]
  readonly process: readonly string[]
  readonly outputFormat?: string
  readonly rules: readonly string[]
  readonly tools: readonly string[]
  readonly model: string
  readonly color?: string
  /** Tools removed from what the agent would otherwise get. */
  readonly disallowedTools: readonly string[]
  readonly maxTurns?: number
  /** Names of skills preloaded into the agent's context. */
  readonly skills: readonly string[]
  readonly effort?: string
  /** Agents this one may call in parallel when it runs as an orchestrator in the agent API. */
  readonly delegates: readonly string[]
}

export type { Result } from './fields.ts'

function resolveTools(raw: Raw, errors: string[]): readonly string[] {
  const { tools, toolPreset } = raw
  if (tools !== undefined && toolPreset !== undefined) {
    errors.push('Use either toolPreset or tools, not both')
    return []
  }
  if (tools !== undefined) {
    if (!Array.isArray(tools) || tools.some((t) => typeof t !== 'string')) {
      errors.push('tools must be a list of tool names')
      return []
    }
    if (tools.length === 0) errors.push('tools must include at least one tool')
    for (const tool of tools.filter((t: string) => !isKnownTool(t))) errors.push(`Unknown tool: ${tool}`)
    return [...tools]
  }
  const preset = toolPreset ?? 'read-only'
  if (typeof preset !== 'string' || !(preset in TOOL_PRESETS)) {
    errors.push(`toolPreset must be one of: ${Object.keys(TOOL_PRESETS).join(', ')}`)
    return []
  }
  return [...TOOL_PRESETS[preset as ToolPreset]]
}

function outputFormat(raw: Raw, errors: string[]): string | undefined {
  const value = raw.outputFormat
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    errors.push('outputFormat must be a string')
    return undefined
  }
  const trimmed = value.trim()
  if (trimmed.length > LIMITS.outputFormat) errors.push(`outputFormat must be at most ${LIMITS.outputFormat} characters`)
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(trimmed)) errors.push('outputFormat contains control characters')
  return trimmed || undefined
}

function maxTurns(raw: Raw, errors: string[]): number | undefined {
  const value = raw.maxTurns
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TURNS_LIMIT) {
    errors.push(`maxTurns must be a whole number from 1 to ${MAX_TURNS_LIMIT}`)
    return undefined
  }
  return value
}

function skillNames(raw: Raw, errors: string[]): readonly string[] {
  const names = list(raw, 'skills', errors)
  for (const name of names.filter((n) => !NAME_PATTERN.test(n))) errors.push(`skills entries must be kebab-case skill names, got ${JSON.stringify(name)}`)
  return names
}

function delegateNames(raw: Raw, ownName: string, errors: string[]): readonly string[] {
  const names = list(raw, 'delegates', errors)
  for (const name of names.filter((n) => !NAME_PATTERN.test(n))) errors.push(`delegates entries must be kebab-case agent names, got ${JSON.stringify(name)}`)
  if (new Set(names).size !== names.length) errors.push('delegates has duplicate entries')
  if (names.includes(ownName)) errors.push('An agent cannot delegate to itself')
  if (names.length > MAX_DELEGATES) errors.push(`delegates may have at most ${MAX_DELEGATES} entries`)
  return names
}

/**
 * Validates untrusted input (CLI flags, a JSON file, model output) and returns a
 * normalised, frozen spec with safe defaults (read-only tools, sonnet). Reports
 * every problem at once.
 */
export function validateSpec(input: unknown): Result<AgentSpec> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['Spec must be a JSON object'] }
  }
  const raw = input as Raw
  const errors: string[] = []

  const name = checkedName(raw, errors)
  if (isReservedAgentName(name)) errors.push(`name "${name}" is reserved for Claude Code's built-in subagents`)
  const spec = {
    name,
    description: singleLine(raw, 'description', LIMITS.description, errors),
    role: singleLine(raw, 'role', LIMITS.role, errors),
    responsibilities: list(raw, 'responsibilities', errors),
    process: list(raw, 'process', errors),
    outputFormat: outputFormat(raw, errors),
    rules: list(raw, 'rules', errors),
    tools: resolveTools(raw, errors),
    model: checkedModel(raw, 'sonnet', errors) ?? 'sonnet',
    color: oneOf(raw, 'color', COLORS, undefined, errors),
    disallowedTools: toolList(raw, 'disallowedTools', isKnownTool, errors),
    maxTurns: maxTurns(raw, errors),
    skills: skillNames(raw, errors),
    effort: oneOf(raw, 'effort', EFFORTS, undefined, errors),
    delegates: delegateNames(raw, name, errors),
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: Object.freeze({
      ...spec,
      responsibilities: Object.freeze([...spec.responsibilities]),
      process: Object.freeze([...spec.process]),
      rules: Object.freeze([...spec.rules]),
      tools: Object.freeze([...spec.tools]),
      disallowedTools: Object.freeze([...spec.disallowedTools]),
      skills: Object.freeze([...spec.skills]),
      delegates: Object.freeze([...spec.delegates]),
    }),
  }
}
