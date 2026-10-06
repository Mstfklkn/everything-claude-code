import { parseAgentMarkdown } from '../subagents/load-md.ts'
import { renderAgent } from './render.ts'
import { KNOWN_TOOLS, MODELS, RISKY_TOOLS, type AgentSpec } from './spec.ts'

export interface LintReport {
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

export interface LintOptions {
  /** Permit tools that write files, run commands or use the network. */
  readonly allowRiskyTools: boolean
  readonly existingNames: readonly string[]
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{12,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
]

const TRIGGER = /\b(use|when|proactively)\b/i
const MIN_DESCRIPTION = 40
const MAX_PROMPT_CHARS = 6000

const hasSecret = (text: string): boolean => SECRET_PATTERNS.some((pattern) => pattern.test(text))
const riskyIn = (tools: readonly string[]): string[] => tools.filter((tool) => RISKY_TOOLS.includes(tool))

function descriptionWarnings(description: string): string[] {
  return [
    ...(description.length < MIN_DESCRIPTION ? [`Description is very short (under ${MIN_DESCRIPTION} characters)`] : []),
    ...(TRIGGER.test(description) ? [] : ["Description should say when to use the agent (for example 'Use PROACTIVELY when ...')"]),
  ]
}

/** Policy checks on a validated spec. Errors block writing; warnings are advice. */
export function lintSpec(spec: AgentSpec, options: LintOptions): LintReport {
  const errors: string[] = []
  const warnings: string[] = []
  const risky = riskyIn(spec.tools)

  if (risky.length > 0 && !options.allowRiskyTools) {
    errors.push(`Risky tools need --allow-risky-tools: ${risky.join(', ')}`)
  } else if (risky.length > 0) {
    warnings.push(`This agent can change files, run commands or use the network: ${risky.join(', ')}`)
  }
  if (options.existingNames.includes(spec.name)) errors.push(`An agent named "${spec.name}" already exists`)
  if (hasSecret(renderAgent(spec))) errors.push('Possible secret found in the agent text; remove it')

  warnings.push(...descriptionWarnings(spec.description))
  if (spec.process.length === 0) warnings.push('No process steps defined; the agent has little guidance')
  if (renderAgent(spec).length > MAX_PROMPT_CHARS) warnings.push(`Prompt is long (over ${MAX_PROMPT_CHARS} characters)`)

  return { errors, warnings }
}

/** Checks an existing agent file against the same rules (risky tools are only warnings here). */
export function lintAgentFile(fileName: string, content: string): LintReport {
  const errors: string[] = []
  const warnings: string[] = []

  let parsed: ReturnType<typeof parseAgentMarkdown>
  try {
    parsed = parseAgentMarkdown(content)
  } catch (error) {
    return { errors: [`Cannot read agent: ${(error as Error).message}`], warnings }
  }

  const { name, definition } = parsed
  if (name !== fileName) errors.push(`Agent name "${name}" does not match the file name "${fileName}"`)
  if (hasSecret(content)) errors.push('Possible secret found in the file')
  if (definition.model && !MODELS.includes(definition.model) && !definition.model.startsWith('claude-')) {
    errors.push(`Unknown model: ${definition.model}`)
  }

  const tools = definition.tools ?? []
  for (const tool of tools.filter((t) => !KNOWN_TOOLS.includes(t))) errors.push(`Unknown tool: ${tool}`)
  if (tools.length === 0) warnings.push('No tools declared; the agent inherits every tool')
  const risky = riskyIn(tools)
  if (risky.length > 0) warnings.push(`Risky tools: ${risky.join(', ')}`)

  warnings.push(...descriptionWarnings(definition.description))
  return { errors, warnings }
}
