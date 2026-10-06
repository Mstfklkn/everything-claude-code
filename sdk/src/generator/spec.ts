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

export const MODELS: readonly string[] = ['sonnet', 'opus', 'haiku', 'inherit']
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
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] }

const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const CONTROL = /[\u0000-\u001f\u007f]/
const TEXT_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/ // newlines and tabs allowed

const LIMITS = { name: 50, description: 600, role: 200, item: 400, items: 15, outputFormat: 1000 } as const

type Raw = Readonly<Record<string, unknown>>

/** A required or optional string on one line (it ends up in the frontmatter or a sentence). */
function singleLine(raw: Raw, key: string, max: number, errors: string[]): string {
  const value = raw[key]
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${key} is required and must be a non-empty string`)
    return ''
  }
  const trimmed = value.trim()
  if (CONTROL.test(trimmed)) errors.push(`${key} must be a single line without control characters`)
  if (trimmed.length > max) errors.push(`${key} must be at most ${max} characters`)
  return trimmed
}

function list(raw: Raw, key: string, errors: string[]): readonly string[] {
  const value = raw[key]
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    errors.push(`${key} must be a list of strings`)
    return []
  }
  const items = value.map((item: string) => item.trim()).filter(Boolean)
  if (items.length > LIMITS.items) errors.push(`${key} may have at most ${LIMITS.items} items`)
  if (items.some((item) => item.length > LIMITS.item)) errors.push(`${key} items must be at most ${LIMITS.item} characters`)
  if (items.some((item) => TEXT_CONTROL.test(item))) errors.push(`${key} items contain control characters`)
  return items
}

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
    for (const tool of tools.filter((t: string) => !KNOWN_TOOLS.includes(t))) errors.push(`Unknown tool: ${tool}`)
    return [...tools]
  }
  const preset = toolPreset ?? 'read-only'
  if (typeof preset !== 'string' || !(preset in TOOL_PRESETS)) {
    errors.push(`toolPreset must be one of: ${Object.keys(TOOL_PRESETS).join(', ')}`)
    return []
  }
  return [...TOOL_PRESETS[preset as ToolPreset]]
}

function oneOf(raw: Raw, key: string, allowed: readonly string[], fallback: string | undefined, errors: string[]) {
  const value = raw[key] ?? fallback
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !allowed.includes(value)) {
    errors.push(`${key} must be one of: ${allowed.join(', ')}`)
    return fallback
  }
  return value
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
  if (TEXT_CONTROL.test(trimmed)) errors.push('outputFormat contains control characters')
  return trimmed || undefined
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

  const name = singleLine(raw, 'name', LIMITS.name, errors)
  if (name !== '' && !NAME_PATTERN.test(name)) {
    errors.push(`name must be lowercase kebab-case (letters, digits, single hyphens), got ${JSON.stringify(name)}`)
  }

  const spec = {
    name,
    description: singleLine(raw, 'description', LIMITS.description, errors),
    role: singleLine(raw, 'role', LIMITS.role, errors),
    responsibilities: list(raw, 'responsibilities', errors),
    process: list(raw, 'process', errors),
    outputFormat: outputFormat(raw, errors),
    rules: list(raw, 'rules', errors),
    tools: resolveTools(raw, errors),
    model: oneOf(raw, 'model', MODELS, 'sonnet', errors) ?? 'sonnet',
    color: oneOf(raw, 'color', COLORS, undefined, errors),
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
    }),
  }
}
