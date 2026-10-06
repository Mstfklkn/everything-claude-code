import fs from 'node:fs'
import path from 'node:path'

import { parseAgentMarkdown } from '../subagents/load-md.ts'
import { draftWithAi, type AiRunner } from './ai.ts'
import { parseGeneratorArgs, USAGE, type GeneratorOptions, type ParsedGeneratorArgs } from './args.ts'
import { lintAgentFile, lintSpec } from './lint.ts'
import { renderAgent } from './render.ts'
import { TOOL_PRESETS, validateSpec, type ToolPreset } from './spec.ts'
import { writeAgentFile } from './write.ts'

export interface GeneratorIo {
  stdout(text: string): void
  stderr(text: string): void
}

export interface GeneratorDeps {
  /** Default target directory (the repo's agents/). */
  readonly agentsDir: string
  /** Enables --ai. Absent means the mode is not configured. */
  readonly ai?: AiRunner
}

const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2

/** Thrown for configuration problems that map to the usage exit code. */
class UsageError extends Error {}

function agentNames(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort()
}

function toolInput(tools: string | undefined): Record<string, unknown> {
  if (tools === undefined) return {}
  return tools in TOOL_PRESETS ? { toolPreset: tools } : { tools: tools.split(',').map((t) => t.trim()).filter(Boolean) }
}

/** Fields given as flags; undefined and empty ones are dropped so they never override a draft. */
function flagInput(o: GeneratorOptions): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    name: o.name, description: o.description, role: o.role, outputFormat: o.output, model: o.model, color: o.color,
    responsibilities: o.responsibilities.length > 0 ? o.responsibilities : undefined,
    process: o.process.length > 0 ? o.process : undefined,
    rules: o.rules.length > 0 ? o.rules : undefined,
    ...toolInput(o.tools),
  }
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

async function buildInput(options: GeneratorOptions, deps: GeneratorDeps): Promise<Record<string, unknown>> {
  if (options.from) return JSON.parse(fs.readFileSync(options.from, 'utf8')) as Record<string, unknown>
  if (options.ai === undefined) return flagInput(options)
  if (!deps.ai) throw new UsageError('AI mode is not configured in this environment')

  const preset = (options.tools && options.tools in TOOL_PRESETS ? options.tools : 'read-only') as ToolPreset
  const draft = await draftWithAi({ description: options.ai, toolPreset: preset, run: deps.ai })
  return { ...draft, ...flagInput(options) }
}

function newAgent(parsed: ParsedGeneratorArgs, input: Record<string, unknown>, dir: string, io: GeneratorIo): number {
  const { options } = parsed
  const validated = validateSpec(input)
  if (!validated.ok) {
    validated.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }

  const spec = validated.value
  const report = lintSpec(spec, {
    allowRiskyTools: options.allowRisky,
    existingNames: options.force ? [] : agentNames(dir),
  })
  if (report.errors.length > 0) {
    report.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }

  const content = renderAgent(spec)
  const warnings = report.warnings.map((w) => `[warning] ${w}\n`).join('')
  if (!options.write) {
    io.stdout(`[preview] ${path.join(dir, `${spec.name}.md`)}\n\n${content}\n${warnings}Nothing written. Re-run with --write to save.\n`)
    return EXIT_OK
  }

  const file = writeAgentFile({ dir, name: spec.name, content, force: options.force })
  io.stdout(`${warnings}[written] ${file}\n`)
  return EXIT_OK
}

function summarize(dir: string, name: string): string {
  try {
    const { definition } = parseAgentMarkdown(fs.readFileSync(path.join(dir, `${name}.md`), 'utf8'))
    const tools = definition.tools?.join(', ') ?? '(all)'
    return `${name}  [${definition.model ?? 'default'}]  ${tools}\n    ${definition.description}\n`
  } catch (error) {
    return `${name}  (invalid: ${(error as Error).message})\n`
  }
}

function validateAgents(parsed: ParsedGeneratorArgs, dir: string, io: GeneratorIo): number {
  const names = parsed.positionals.length > 0 ? [...parsed.positionals] : agentNames(dir)
  let failed = false

  for (const name of names) {
    const file = path.join(dir, `${name}.md`)
    const report = fs.existsSync(file)
      ? lintAgentFile(name, fs.readFileSync(file, 'utf8'))
      : { errors: [`Agent not found: ${name}`], warnings: [] as string[] }
    failed ||= report.errors.length > 0

    if (report.errors.length + report.warnings.length === 0) io.stdout(`ok  ${name}\n`)
    else io.stdout(`${report.errors.length > 0 ? 'FAIL' : 'ok  '} ${name}\n`)
    report.errors.forEach((e) => io.stderr(`  error (${name}): ${e}\n`))
    report.warnings.forEach((w) => io.stdout(`  warning: ${w}\n`))
  }
  return failed ? EXIT_FAILED : EXIT_OK
}

function showAgent(name: string, dir: string, io: GeneratorIo): number {
  const file = path.join(dir, `${name}.md`)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !fs.existsSync(file)) {
    io.stderr(`Agent not found: ${name}\n`)
    return EXIT_FAILED
  }
  io.stdout(fs.readFileSync(file, 'utf8'))
  return EXIT_OK
}

async function dispatch(parsed: ParsedGeneratorArgs, deps: GeneratorDeps, io: GeneratorIo): Promise<number> {
  const dir = parsed.options.dir ?? deps.agentsDir

  switch (parsed.command) {
    case 'list':
      io.stdout(agentNames(dir).map((name) => summarize(dir, name)).join(''))
      return EXIT_OK
    case 'show':
      return showAgent(parsed.positionals[0], dir, io)
    case 'validate':
      return validateAgents(parsed, dir, io)
    default:
      return newAgent(parsed, await buildInput(parsed.options, deps), dir, io)
  }
}

/**
 * Agent generator CLI. Returns the exit code: 0 success, 1 validation or write
 * failure, 2 usage or configuration error.
 */
export async function runGeneratorCli(argv: readonly string[], io: GeneratorIo, deps: GeneratorDeps): Promise<number> {
  let parsed: ParsedGeneratorArgs
  try {
    parsed = parseGeneratorArgs(argv)
  } catch (error) {
    io.stderr(`${(error as Error).message}\n\n${USAGE}\n`)
    return EXIT_USAGE
  }
  if (parsed.command === 'help') {
    io.stdout(`${USAGE}\n`)
    return EXIT_OK
  }

  try {
    return await dispatch(parsed, deps, io)
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`)
    return error instanceof UsageError ? EXIT_USAGE : EXIT_FAILED
  }
}
