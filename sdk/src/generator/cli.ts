import fs from 'node:fs'

import { draftWithAi } from './ai.ts'
import { parseGeneratorArgs, USAGE, type GeneratorOptions, type ParsedGeneratorArgs } from './args.ts'
import { lineDiff } from './diff.ts'
import { editItem, improveItem } from './edit-commands.ts'
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, UsageError, type GeneratorDeps, type GeneratorIo } from './io.ts'
import { readExisting } from './existing.ts'
import { KINDS, type Kind } from './kinds.ts'
import type { Described } from './similarity.ts'
import { TOOL_PRESETS, type ToolPreset } from './spec.ts'

export type { GeneratorDeps, GeneratorIo } from './io.ts'

function targetDir(options: GeneratorOptions, deps: GeneratorDeps): string {
  const dir = options.dir ?? { agent: deps.agentsDir, skill: deps.skillsDir, command: deps.commandsDir }[options.kind]
  if (!dir) throw new UsageError(`No directory is configured for ${options.kind}s; pass --dir`)
  return dir
}

function toolInput(tools: string | undefined, kind: GeneratorOptions['kind']): Record<string, unknown> {
  if (tools === undefined) return {}
  const isPreset = tools in TOOL_PRESETS
  const list = isPreset ? [...TOOL_PRESETS[tools as ToolPreset]] : tools.split(',').map((t) => t.trim()).filter(Boolean)

  if (kind !== 'agent') return { allowedTools: list }
  return isPreset ? { toolPreset: tools } : { tools: list }
}

/** Spec fields for the chosen kind, taken from flags. Empty and undefined ones are dropped. */
function flagInput(o: GeneratorOptions): Record<string, unknown> {
  const common = { name: o.name, description: o.description, rules: o.rules, ...toolInput(o.tools, o.kind) }
  const fields: Record<string, unknown> =
    o.kind === 'agent'
      ? {
          ...common, role: o.role, responsibilities: o.responsibilities, process: o.process, outputFormat: o.output, model: o.model, color: o.color,
          maxTurns: /^\d+$/.test(o.maxTurns ?? '') ? Number(o.maxTurns) : o.maxTurns,
          effort: o.effort,
          disallowedTools: o.disallowTools?.split(',').map((t) => t.trim()).filter(Boolean),
          skills: o.skills,
        }
      : o.kind === 'skill'
        ? { ...common, purpose: o.purpose, whenToUse: o.whenToUse, steps: o.process, disableModelInvocation: o.disableModelInvocation || undefined }
        : { ...common, purpose: o.purpose, argumentHint: o.argumentHint, steps: o.process, model: o.model }

  const present = ([, value]: [string, unknown]) => value !== undefined && !(Array.isArray(value) && value.length === 0)
  return Object.fromEntries(Object.entries(fields).filter(present))
}

/** The model's draft with the caller's flags on top. An explicit tool list replaces the draft's preset. */
function mergeDraft(draft: Record<string, unknown>, options: GeneratorOptions): Record<string, unknown> {
  const flags = flagInput(options)
  const { toolPreset: _preset, ...withoutPreset } = draft
  return { ...('tools' in flags ? withoutPreset : draft), ...flags }
}

/** Problems the model could fix by rewording. Risky tools are the caller's decision, so they are not among them. */
function draftCheck(options: GeneratorOptions, kind: Kind, existingNames: readonly string[]) {
  return (draft: Record<string, unknown>): readonly string[] => {
    const validated = kind.validate(mergeDraft(draft, options))
    if (!validated.ok) return validated.errors
    const report = kind.lint(validated.value as never, { allowRiskyTools: true, existingNames })
    return report.errors
  }
}

async function buildInput(
  options: GeneratorOptions,
  deps: GeneratorDeps,
  kind: Kind,
  existing: readonly Described[],
): Promise<Record<string, unknown>> {
  if (options.from) return JSON.parse(fs.readFileSync(options.from, 'utf8')) as Record<string, unknown>
  if (options.ai === undefined) return flagInput(options)
  if (!deps.ai) throw new UsageError('AI mode is not configured in this environment')

  const preset = (options.tools && options.tools in TOOL_PRESETS ? options.tools : 'read-only') as ToolPreset
  const existingNames = options.force ? [] : existing.map((item) => item.name)
  const draft = await draftWithAi({
    description: options.ai,
    kind: options.kind,
    toolPreset: preset,
    run: deps.ai,
    existing,
    language: options.lang,
    model: options.draftModel,
    check: draftCheck(options, kind, existingNames),
  })
  return mergeDraft(draft, options)
}

/** With --force, shows what the new text does to the file it replaces. */
function replacementDiff(kind: Kind, dir: string, name: string, content: string, force: boolean): string {
  const file = kind.filePath(dir, name)
  if (!force || !fs.existsSync(file)) return ''
  const diff = lineDiff(fs.readFileSync(file, 'utf8'), content)
  return diff === '' ? '[diff] identical to the existing file\n' : `[diff] replaces the existing file:\n${diff}\n`
}

function newItem(
  parsed: ParsedGeneratorArgs,
  kind: Kind,
  input: Record<string, unknown>,
  dir: string,
  existing: readonly Described[],
  io: GeneratorIo,
): number {
  const { options } = parsed
  const validated = kind.validate(input)
  if (!validated.ok) {
    validated.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }

  const spec = validated.value as never
  const report = kind.lint(spec, { allowRiskyTools: options.allowRisky, existingNames: options.force ? [] : existing.map((item) => item.name), existing })
  if (report.errors.length > 0) {
    report.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }

  const content = kind.render(spec)
  const warnings = report.warnings.map((w) => `[warning] ${w}\n`).join('')
  if (!options.write) {
    io.stdout(`[preview] ${kind.filePath(dir, validated.value.name)}\n\n${content}\n${replacementDiff(kind, dir, validated.value.name, content, options.force)}${warnings}Nothing written. Re-run with --write to save.\n`)
    return EXIT_OK
  }

  const file = kind.write({ dir, name: validated.value.name, content, force: options.force })
  io.stdout(`${warnings}[written] ${file}\n`)
  return EXIT_OK
}

function summarize(kind: Kind, dir: string, name: string): string {
  try {
    return kind.summarize(fs.readFileSync(kind.filePath(dir, name), 'utf8'), name)
  } catch (error) {
    return `${name}  (invalid: ${(error as Error).message})\n`
  }
}

function validateItems(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, io: GeneratorIo): number {
  const names = parsed.positionals.length > 0 ? [...parsed.positionals] : kind.names(dir)
  let failed = false

  for (const name of names) {
    const file = kind.filePath(dir, name)
    const report = fs.existsSync(file)
      ? kind.lintFile(name, fs.readFileSync(file, 'utf8'))
      : { errors: [`Not found: ${name}`], warnings: [] as string[] }
    failed ||= report.errors.length > 0

    io.stdout(report.errors.length > 0 ? `FAIL ${name}\n` : `ok   ${name}\n`)
    report.errors.forEach((e) => io.stderr(`  error (${name}): ${e}\n`))
    report.warnings.forEach((w) => io.stdout(`  warning: ${w}\n`))
  }
  return failed ? EXIT_FAILED : EXIT_OK
}

function showItem(name: string, kind: Kind, dir: string, io: GeneratorIo): number {
  const file = kind.filePath(dir, name)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !fs.existsSync(file)) {
    io.stderr(`Not found: ${name}\n`)
    return EXIT_FAILED
  }
  io.stdout(fs.readFileSync(file, 'utf8'))
  return EXIT_OK
}

async function dispatch(parsed: ParsedGeneratorArgs, deps: GeneratorDeps, io: GeneratorIo): Promise<number> {
  const kind = KINDS[parsed.options.kind]
  const dir = targetDir(parsed.options, deps)

  switch (parsed.command) {
    case 'list':
      io.stdout(kind.names(dir).map((name) => summarize(kind, dir, name)).join(''))
      return EXIT_OK
    case 'show':
      return showItem(parsed.positionals[0], kind, dir, io)
    case 'validate':
      return validateItems(parsed, kind, dir, io)
    case 'edit':
      return editItem(parsed, kind, dir, io)
    case 'improve':
      return improveItem(parsed, kind, dir, deps, io)
    default: {
      const existing = readExisting(kind, dir)
      return newItem(parsed, kind, await buildInput(parsed.options, deps, kind, existing), dir, existing, io)
    }
  }
}

/**
 * Generator CLI for agents, skills and slash commands. Returns the exit code:
 * 0 success, 1 validation or write failure, 2 usage or configuration error.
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
