import fs from 'node:fs'

import { parseGeneratorArgs, USAGE, type GeneratorOptions, type ParsedGeneratorArgs } from './args.ts'
import { editItem, improveItem } from './edit-commands.ts'
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, UsageError, type GeneratorDeps, type GeneratorIo } from './io.ts'
import { readExisting, tryMeta } from './existing.ts'
import { delegateProblems } from './lint.ts'
import { KINDS, type Kind } from './kinds.ts'
import { newItem } from './new-command.ts'
import { emit, failed } from './outcome.ts'

export type { GeneratorDeps, GeneratorIo } from './io.ts'

function targetDir(options: GeneratorOptions, deps: GeneratorDeps): string {
  const dir = options.dir ?? { agent: deps.agentsDir, skill: deps.skillsDir, command: deps.commandsDir }[options.kind]
  if (!dir) throw new UsageError(`No directory is configured for ${options.kind}s; pass --dir`)
  return dir
}

const printJson = (io: GeneratorIo, data: unknown): void => io.stdout(`${JSON.stringify(data, null, 2)}\n`)

function summarize(kind: Kind, dir: string, name: string): string {
  try {
    return kind.summarize(fs.readFileSync(kind.filePath(dir, name), 'utf8'), name)
  } catch (error) {
    return `${name}  (invalid: ${(error as Error).message})\n`
  }
}

function listItems(options: GeneratorOptions, kind: Kind, dir: string, io: GeneratorIo): number {
  if (options.json) {
    printJson(io, { items: readExisting(kind, dir).map((item) => ({ ...item, file: kind.filePath(dir, item.name) })) })
  } else {
    io.stdout(kind.names(dir).map((name) => summarize(kind, dir, name)).join(''))
  }
  return EXIT_OK
}

interface ItemCheck {
  readonly name: string
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

const delegatesOf = (text: string): string[] => (tryMeta(text).delegates ?? '').split(',').map((d) => d.trim()).filter(Boolean)

/** Lints one stored item. With --strict its warnings count as errors. */
function checkItem(kind: Kind, dir: string, name: string, strict: boolean): ItemCheck {
  const file = kind.filePath(dir, name)
  const report = fs.existsSync(file)
    ? kind.lintFile(name, fs.readFileSync(file, 'utf8'))
    : { errors: [`Not found: ${name}`], warnings: [] as string[] }
  const delegates = kind.label === 'agent' && fs.existsSync(file) ? delegatesOf(fs.readFileSync(file, 'utf8')) : []
  const checked = { errors: [...report.errors, ...delegateProblems(name, delegates, readExisting(kind, dir))], warnings: report.warnings }
  return strict
    ? { name, errors: [...checked.errors, ...checked.warnings.map((w) => `(--strict) ${w}`)], warnings: [] }
    : { name, ...checked }
}

function validateItems(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, io: GeneratorIo): number {
  const { options } = parsed
  const names = parsed.positionals.length > 0 ? [...parsed.positionals] : kind.names(dir)
  const checks = names.map((name) => checkItem(kind, dir, name, options.strict))
  const ok = checks.every((check) => check.errors.length === 0)

  if (options.json) {
    printJson(io, { ok, results: checks.map((check) => ({ ...check, ok: check.errors.length === 0 })) })
    return ok ? EXIT_OK : EXIT_FAILED
  }
  for (const check of checks) {
    io.stdout(check.errors.length > 0 ? `FAIL ${check.name}\n` : `ok   ${check.name}\n`)
    check.errors.forEach((e) => io.stderr(`  error (${check.name}): ${e}\n`))
    check.warnings.forEach((w) => io.stdout(`  warning: ${w}\n`))
  }
  return ok ? EXIT_OK : EXIT_FAILED
}

function showItem(options: GeneratorOptions, name: string, kind: Kind, dir: string, io: GeneratorIo): number {
  const file = kind.filePath(dir, name)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !fs.existsSync(file)) {
    return options.json ? emit(failed([`Not found: ${name}`]), true, io) : (io.stderr(`Not found: ${name}\n`), EXIT_FAILED)
  }
  const content = fs.readFileSync(file, 'utf8')
  if (options.json) printJson(io, { ok: true, name, file, content })
  else io.stdout(content)
  return EXIT_OK
}

async function dispatch(parsed: ParsedGeneratorArgs, deps: GeneratorDeps, io: GeneratorIo): Promise<number> {
  const kind = KINDS[parsed.options.kind]
  const dir = targetDir(parsed.options, deps)

  switch (parsed.command) {
    case 'list':
      return listItems(parsed.options, kind, dir, io)
    case 'show':
      return showItem(parsed.options, parsed.positionals[0], kind, dir, io)
    case 'validate':
      return validateItems(parsed, kind, dir, io)
    case 'edit':
      return editItem(parsed, kind, dir, io)
    case 'improve':
      return improveItem(parsed, kind, dir, deps, io)
    default:
      return newItem(parsed, kind, dir, deps, io)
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
    const code = error instanceof UsageError ? EXIT_USAGE : EXIT_FAILED
    if (parsed.options.json) {
      emit(failed([(error as Error).message]), true, io)
    } else {
      io.stderr(`${(error as Error).message}\n`)
    }
    return code
  }
}
