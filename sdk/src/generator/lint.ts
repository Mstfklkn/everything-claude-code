import { parseAgentMarkdown, splitFrontmatter } from '../subagents/load-md.ts'
import type { CommandSpec, SkillSpec } from './doc-spec.ts'
import { renderAgent, renderCommand, renderSkill } from './render.ts'
import { descriptionOverlap, type Described } from './similarity.ts'
import { EFFORTS, isBuiltinSubagent, isKnownTool, isRiskyTool, isValidModel, type AgentSpec } from './spec.ts'

export interface LintReport {
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

export interface LintOptions {
  /** Permit tools that write files, run commands or use the network. */
  readonly allowRiskyTools: boolean
  readonly existingNames: readonly string[]
  /** Existing items with descriptions; enables the overlap warning. */
  readonly existing?: readonly Described[]
}

function overlapWarnings(name: string, description: string, options: LintOptions): string[] {
  const overlap = descriptionOverlap(description, options.existing ?? [], name)
  return overlap
    ? [`Description overlaps with existing "${overlap.name}" (${Math.round(overlap.score * 100)}% of its key words); consider extending that one instead`]
    : []
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{12,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AIza[0-9A-Za-z_-]{30,}/,
  /ASIA[0-9A-Z]{12,}/,
  /glpat-[A-Za-z0-9_-]{16,}/,
  /npm_[A-Za-z0-9]{30,}/,
  // key=value with a long value that mixes letters and digits (a placeholder or a word does not).
  /\b(?:api[_-]?key|access[_-]?token|auth|token|secret|password|passwd)=(?=[\w.~+/-]*\d)(?=[\w.~+/-]*[A-Za-z])[\w.~+/-]{20,}/i,
]

const TRIGGER = /\b(use|when|proactively)\b/i
const MIN_DESCRIPTION = 40
const MAX_PROMPT_CHARS = 6000

const SHELL_USE = /\b(git\s+(diff|log|status|show|blame|commit|checkout|add|push|pull)|npm\s+(run|test|install|ci)|npx\s+\w|yarn\s+\w|pnpm\s+\w|pytest|docker\s+\w|make\s+\w)/i

/** Warns when instructions rely on shell commands the agent has no tool to run. */
function shellMismatch(text: string, tools: readonly string[]): string[] {
  const hit = SHELL_USE.exec(text)?.[0]
  return hit && !tools.includes('Bash')
    ? [`The text mentions shell commands (for example "${hit}") but Bash is not among the tools; the agent cannot run them`]
    : []
}

/** Every secret-looking string in a text. */
const secretsIn = (text: string): string[] =>
  SECRET_PATTERNS.flatMap((pattern) => [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`))].map((m) => m[0]))

/** True when `after` holds a secret-looking string that `before` did not. */
export const newSecrets = (before: string, after: string): boolean => {
  const known = new Set(secretsIn(before))
  return secretsIn(after).some((secret) => !known.has(secret))
}

const hasSecret = (text: string): boolean => SECRET_PATTERNS.some((pattern) => pattern.test(text))
const riskyIn = (tools: readonly string[]): string[] => tools.filter(isRiskyTool)

const TRIGGER_ADVICE = {
  agent: "Description should say when to use the agent (for example 'Use PROACTIVELY when ...')",
  skill: "Description should say when Claude should use the skill (for example 'Use this skill when ...')",
} as const

function descriptionWarnings(description: string, kind: keyof typeof TRIGGER_ADVICE = 'agent'): string[] {
  return [
    ...(description.length < MIN_DESCRIPTION ? [`Description is very short (under ${MIN_DESCRIPTION} characters)`] : []),
    ...(TRIGGER.test(description) ? [] : [TRIGGER_ADVICE[kind]]),
  ]
}

/**
 * Problems with an agent's delegates: each must be an existing agent that is not itself an orchestrator
 * (delegation goes one level deep). `existing` is every agent in the directory.
 */
export function delegateProblems(self: string, delegates: readonly string[], existing: readonly Described[]): string[] {
  return delegates.flatMap((name) => {
    if (name === self) return ['An agent cannot delegate to itself']
    if (isBuiltinSubagent(name)) return [] // Claude Code's own subagents have no file and never delegate
    const found = existing.find((item) => item.name === name)
    if (!found) return [`Unknown delegate: ${name} (there is no agent with that name)`]
    return (found.delegates ?? []).length > 0 ? [`Delegate "${name}" is itself an orchestrator; delegation goes one level deep`] : []
  })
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
  if (options.existing) errors.push(...delegateProblems(spec.name, spec.delegates, options.existing))
  const text = renderAgent(spec)
  if (hasSecret(text)) errors.push('Possible secret found in the agent text; remove it')

  warnings.push(...descriptionWarnings(spec.description))
  warnings.push(...overlapWarnings(spec.name, spec.description, options))
  warnings.push(...shellMismatch(text.replace(/^---[\s\S]*?---\n/, ''), spec.tools))
  if (spec.process.length === 0) warnings.push('No process steps defined; the agent has little guidance')
  if (text.length > MAX_PROMPT_CHARS) warnings.push(`Prompt is long (over ${MAX_PROMPT_CHARS} characters)`)

  return { errors, warnings }
}

/** Errors in the optional SDK frontmatter keys of an agent file (all are single-line values). */
function sdkFieldErrors(content: string): string[] {
  const { meta } = splitFrontmatter(content)
  const errors: string[] = []
  const turns = meta.maxTurns
  if (turns !== undefined && !(/^\d+$/.test(turns) && Number(turns) >= 1)) {
    errors.push(`maxTurns must be a positive whole number, got ${JSON.stringify(turns)}`)
  }
  if (meta.effort !== undefined && !EFFORTS.includes(meta.effort) && !/^\d+$/.test(meta.effort)) errors.push(`Unknown effort: ${meta.effort}`)
  const denied = (meta.disallowedTools ?? '').split(',').map((t) => t.trim()).filter(Boolean)
  for (const tool of denied.filter((t) => !isKnownTool(t))) errors.push(`Unknown tool in disallowedTools: ${tool}`)
  return errors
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
  if (definition.model && !isValidModel(definition.model)) {
    errors.push(`Unknown model: ${definition.model}`)
  }

  const tools = definition.tools ?? []
  for (const tool of tools.filter((t) => !isKnownTool(t))) errors.push(`Unknown tool: ${tool}`)
  errors.push(...sdkFieldErrors(content))
  if (tools.length === 0) warnings.push('No tools declared; the agent inherits every tool')
  const risky = riskyIn(tools)
  if (risky.length > 0) warnings.push(`Risky tools: ${risky.join(', ')}`)

  warnings.push(...descriptionWarnings(definition.description))
  warnings.push(...shellMismatch(definition.prompt, tools))
  return { errors, warnings }
}

// ---- skills and slash commands -------------------------------------------

/** Splits an `allowed-tools` value on commas outside parentheses, e.g. `Read, Bash(git add:*)`. */
const parseToolList = (value: string): string[] =>
  value.replace(/^\[|\]$/g, '').split(/,(?![^(]*\))/).map((t) => t.trim()).filter(Boolean)

const baseTool = (tool: string): string => tool.replace(/\(.*$/, '')

function preApprovedToolFindings(tools: readonly string[], options: LintOptions): LintReport {
  const risky = riskyIn(tools)
  if (risky.length === 0) return { errors: [], warnings: [] }
  return options.allowRiskyTools
    ? { errors: [], warnings: [`Pre-approved tools run without asking for permission: ${risky.join(', ')}`] }
    : { errors: [`Risky tools need --allow-risky-tools: ${risky.join(', ')}`], warnings: [] }
}

interface DocLintInput {
  readonly name: string
  readonly description: string
  readonly text: string
  readonly allowedTools: readonly string[]
  readonly steps: readonly string[]
  readonly adviseOnDescription: string | undefined
}

function lintDocument(input: DocLintInput, options: LintOptions): LintReport {
  const tools = preApprovedToolFindings(input.allowedTools, options)
  const errors = [...tools.errors]
  if (options.existingNames.includes(input.name)) errors.push(`"${input.name}" already exists`)
  if (hasSecret(input.text)) errors.push('Possible secret found in the text; remove it')

  const warnings = [
    ...tools.warnings,
    ...overlapWarnings(input.name, input.description, options),
    ...(input.adviseOnDescription === undefined ? [] : descriptionWarnings(input.adviseOnDescription, 'skill')),
    ...(input.steps.length === 0 ? ['No steps defined; add the steps Claude should follow'] : []),
  ]
  return { errors, warnings }
}

/** Policy checks on a validated skill. */
export function lintSkillSpec(spec: SkillSpec, options: LintOptions): LintReport {
  return lintDocument(
    { name: spec.name, description: spec.description, text: renderSkill(spec), allowedTools: spec.allowedTools, steps: spec.steps, adviseOnDescription: spec.description },
    options,
  )
}

/** Policy checks on a validated slash command. Commands are invoked by name, so no trigger advice. */
export function lintCommandSpec(spec: CommandSpec, options: LintOptions): LintReport {
  return lintDocument(
    { name: spec.name, description: spec.description, text: renderCommand(spec), allowedTools: spec.allowedTools, steps: spec.steps, adviseOnDescription: undefined },
    options,
  )
}

/** Frontmatter of a skill or command. It is optional, so its absence is advice rather than an error. */
function readFrontmatter(content: string, advice: string): { meta: Record<string, string>; warnings: string[] } {
  try {
    return { meta: splitFrontmatter(content).meta, warnings: [] }
  } catch {
    return { meta: {}, warnings: [advice] }
  }
}

function lintFileTools(meta: Record<string, string>): LintReport {
  const tools = meta['allowed-tools'] ? parseToolList(meta['allowed-tools']) : []
  const errors = tools.filter((t) => !isKnownTool(t)).map(baseTool).map((t) => `Unknown tool: ${t}`)
  const risky = riskyIn(tools)
  return { errors, warnings: risky.length > 0 ? [`Pre-approved risky tools: ${risky.join(', ')}`] : [] }
}

const SKILL_ADVICE = 'No frontmatter: add name and description so Claude Code can list and trigger this skill'
const COMMAND_ADVICE = 'No frontmatter: without a description Claude Code does not list this command'

/** Checks an existing skills/<name>/SKILL.md. Missing frontmatter or description is a warning. */
export function lintSkillFile(folderName: string, content: string): LintReport {
  const { meta, warnings } = readFrontmatter(content, SKILL_ADVICE)
  const errors: string[] = []

  if (meta.name !== undefined && meta.name !== folderName) {
    errors.push(`Skill name "${meta.name}" does not match the folder name "${folderName}"`)
  }
  if (hasSecret(content)) errors.push('Possible secret found in the file')
  if (Object.keys(meta).length > 0 && !meta.description) warnings.push('Missing description: Claude Code will not know when to use this skill')

  const tools = lintFileTools(meta)
  return {
    errors: [...errors, ...tools.errors],
    warnings: [...warnings, ...tools.warnings, ...(meta.description ? descriptionWarnings(meta.description, 'skill') : [])],
  }
}

/** Checks an existing commands/<name>.md. Missing frontmatter or description is a warning. */
export function lintCommandFile(_fileName: string, content: string): LintReport {
  const { meta, warnings } = readFrontmatter(content, COMMAND_ADVICE)
  const errors: string[] = []

  if (hasSecret(content)) errors.push('Possible secret found in the file')
  if (meta.model && !isValidModel(meta.model)) errors.push(`Unknown model: ${meta.model}`)
  if (Object.keys(meta).length > 0 && !meta.description) warnings.push('Missing description: Claude Code does not list this command')

  const tools = lintFileTools(meta)
  return { errors: [...errors, ...tools.errors], warnings: [...warnings, ...tools.warnings] }
}
