import fs from 'node:fs'

import { askForJson, buildImprovePrompt } from './ai.ts'
import type { ParsedGeneratorArgs } from './args.ts'
import { lineDiff } from './diff.ts'
import { planEdit } from './edit-plan.ts'
import { LIMITS, singleLine } from './fields.ts'
import { applyEdit, type FieldValue } from './frontmatter-edit.ts'
import { EXIT_FAILED, EXIT_OK, UsageError, type GeneratorDeps, type GeneratorIo } from './io.ts'
import type { Kind } from './kinds.ts'
import type { LintReport } from './lint.ts'
import { splitFrontmatter } from '../subagents/load-md.ts'

const MAX_BODY = 20_000
const BODY_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/
const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/

/** Reads an existing item, or reports it as missing. Names that could leave the directory count as missing. */
function readItem(kind: Kind, dir: string, name: string, io: GeneratorIo): string | undefined {
  const file = kind.filePath(dir, name)
  if (!SAFE_NAME.test(name) || !fs.existsSync(file)) {
    io.stderr(`Not found: ${name}\n`)
    return undefined
  }
  return fs.readFileSync(file, 'utf8')
}

/** Errors the edit introduces. Problems the file already had do not block fixing something else. */
function newErrors(kind: Kind, name: string, before: string, after: string): LintReport {
  const was = kind.lintFile(name, before)
  const now = kind.lintFile(name, after)
  return { errors: now.errors.filter((e) => !was.errors.includes(e)), warnings: now.warnings }
}

/** Shows the change, or writes it when asked. The file is re-read first so a concurrent change is never overwritten. */
function finish(kind: Kind, dir: string, name: string, before: string, after: string, write: boolean, io: GeneratorIo): number {
  if (before === after) {
    io.stdout('No changes: the file already looks like this.\n')
    return EXIT_OK
  }
  const report = newErrors(kind, name, before, after)
  if (report.errors.length > 0) {
    report.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }

  const file = kind.filePath(dir, name)
  const warnings = report.warnings.map((w) => `[warning] ${w}\n`).join('')
  if (!write) {
    io.stdout(`[preview] ${file}\n\n${lineDiff(before, after)}\n${warnings}Nothing written. Re-run with --write to save.\n`)
    return EXIT_OK
  }

  if (fs.readFileSync(file, 'utf8') !== before) throw new Error(`${file} changed while it was being edited; run the command again`)
  kind.write({ dir, name, content: after, force: true })
  io.stdout(`${warnings}[written] ${file}\n`)
  return EXIT_OK
}

/** `edit <name>`: changes frontmatter fields and leaves the body and every other key as they are. */
export function editItem(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, io: GeneratorIo): number {
  const name = parsed.positionals[0]
  const before = readItem(kind, dir, name, io)
  if (before === undefined) return EXIT_FAILED

  const plan = planEdit(parsed.options, parsed.options.kind, splitFrontmatter(before).meta)
  if (!plan.ok) {
    plan.errors.forEach((e) => io.stderr(`error: ${e}\n`))
    return EXIT_FAILED
  }
  if (Object.keys(plan.value.fields).length === 0) throw new UsageError('edit needs at least one change, for example --description, --model, --tools or --unset')

  return finish(kind, dir, name, before, applyEdit(before, plan.value.fields), parsed.options.write, io)
}

interface Improvement {
  readonly description?: string
  readonly body: string
}

/** Checks a model reply for `improve` and returns what is wrong with it. */
function improvementProblems(reply: Record<string, unknown>, kind: Kind, name: string, before: string): readonly string[] {
  const problems: string[] = []
  const { description, body } = reply
  if (description !== undefined) singleLine({ description }, 'description', LIMITS.description, problems)
  if (typeof body !== 'string' || body.trim() === '') problems.push('body is required and must be the new markdown body')
  else if (body.length > MAX_BODY || BODY_CONTROL.test(body.replace(/\r\n/g, '\n'))) {
    problems.push(`body must be at most ${MAX_BODY} characters without control characters`)
  }
  if (problems.length > 0) return problems
  return newErrors(kind, name, before, applyImprovement(before, reply as unknown as Improvement)).errors
}

const applyImprovement = (before: string, { description, body }: Improvement): string => {
  const fields: Record<string, FieldValue> = description === undefined ? {} : { description: description.trim() }
  return applyEdit(before, fields, body)
}

/**
 * `improve <name> --ai "<request>"`: a model rewrites the body (and maybe the
 * description). Tools, model and every other key stay as they are.
 */
export async function improveItem(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, deps: GeneratorDeps, io: GeneratorIo): Promise<number> {
  const { options } = parsed
  const name = parsed.positionals[0]
  if (options.ai === undefined) throw new UsageError('improve needs --ai "<request>" describing what to change')
  if (!deps.ai) throw new UsageError('AI mode is not configured in this environment')

  const before = readItem(kind, dir, name, io)
  if (before === undefined) return EXIT_FAILED

  const reply = await askForJson({
    prompt: buildImprovePrompt(options.kind, before, options.ai, options.lang),
    run: deps.ai,
    model: options.draftModel,
    check: (candidate) => improvementProblems(candidate, kind, name, before),
  })
  return finish(kind, dir, name, before, applyImprovement(before, reply as unknown as Improvement), options.write, io)
}
