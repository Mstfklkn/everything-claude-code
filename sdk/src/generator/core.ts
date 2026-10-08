import { askForJson, buildImprovePrompt, type AiRunner, type DraftKind, type DraftLanguage } from './ai.ts'
import { tryMeta } from './existing.ts'
import { LIMITS, checkedName, singleLine, type Result } from './fields.ts'
import { applyEdit, type FieldValue } from './frontmatter-edit.ts'
import type { Kind } from './kinds.ts'
import { newSecrets, type LintReport } from './lint.ts'
import type { Described } from './similarity.ts'

// The parts of the generator that do not touch the disk or the terminal. The CLI and the
// management panel both build on them, so a rule is written once.

const MAX_BODY = 20_000
const BODY_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/

export type Prepared =
  | { readonly ok: true; readonly name: string; readonly content: string; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly errors: readonly string[] }

export interface PrepareOptions {
  /** Every item that exists now (names, descriptions, delegates). */
  readonly existing: readonly Described[]
  /** The name may already exist. */
  readonly force: boolean
  readonly allowRisky: boolean
}

/** Validates and lints a spec and renders it. Nothing is written. */
export function prepareCreate(kind: Kind, input: unknown, options: PrepareOptions): Prepared {
  const validated = kind.validate(input)
  if (!validated.ok) return { ok: false, errors: validated.errors }

  const spec = validated.value as never
  const existingNames = options.force ? [] : options.existing.map((item) => item.name)
  const report = kind.lint(spec, { allowRiskyTools: options.allowRisky, existingNames, existing: options.existing })
  if (report.errors.length > 0) return { ok: false, errors: report.errors }
  return { ok: true, name: validated.value.name, content: kind.render(spec), warnings: report.warnings }
}

/** Errors an edit introduces. Problems the file already had do not block fixing something else. */
export function newErrors(kind: Kind, name: string, before: string, after: string): LintReport {
  const was = kind.lintFile(name, before)
  const now = kind.lintFile(name, after)
  const secret = newSecrets(before, after) ? ['Possible secret found in the new text; remove it'] : []
  return { errors: [...now.errors.filter((e) => !was.errors.includes(e)), ...secret], warnings: now.warnings }
}

export interface Improvement {
  readonly description?: string
  readonly body: string
}

export const applyImprovement = (before: string, { description, body }: Improvement): string => {
  const fields: Record<string, FieldValue> = description === undefined ? {} : { description: description.trim() }
  return applyEdit(before, fields, body)
}

/** What is wrong with a model reply for `improve` (empty when it is fine). */
export function improvementProblems(reply: Record<string, unknown>, kind: Kind, name: string, before: string): readonly string[] {
  const problems: string[] = []
  const { description, body } = reply
  if (description !== undefined) singleLine({ description }, 'description', LIMITS.description, problems)
  if (typeof body !== 'string' || body.trim() === '') problems.push('body is required and must be the new markdown body')
  else if (body.length > MAX_BODY || BODY_CONTROL.test(body.replace(/\r\n/g, '\n'))) {
    problems.push(`body must be at most ${MAX_BODY} characters without control characters`)
  } else if (!/^---\r?\n/.test(before) && /^---\s*$/.test(body.trimStart().split(/\r?\n/, 1)[0])) {
    // A body that opens its own frontmatter would become the file's header when the original has none.
    problems.push('body must not start with a frontmatter block (---)')
  }
  if (problems.length > 0) return problems
  return newErrors(kind, name, before, applyImprovement(before, reply as unknown as Improvement)).errors
}

export interface ImproveOptions {
  readonly kind: Kind
  readonly kindName: DraftKind
  readonly name: string
  readonly before: string
  readonly request: string
  readonly run: AiRunner
  readonly model?: string
  readonly language?: DraftLanguage
}

/**
 * Asks a model to rewrite an item's body (and maybe its description) and returns the
 * new file text. Tools, model and every other key stay as they are. Nothing is written.
 */
export async function improveContent(options: ImproveOptions): Promise<string> {
  const { kind, name, before } = options
  const reply = await askForJson({
    prompt: buildImprovePrompt(options.kindName, before, options.request, options.language),
    run: options.run,
    model: options.model,
    check: (candidate) => improvementProblems(candidate, kind, name, before),
  })
  return applyImprovement(before, reply as unknown as Improvement)
}

/** A copy of an item's text under a new name (and optionally a new description); the body is kept. */
export function cloneContent(source: string, newName: string, description?: string): Result<{ readonly name: string; readonly content: string }> {
  const errors: string[] = []
  const name = checkedName({ name: newName }, errors)
  const newDescription = description === undefined ? undefined : singleLine({ description }, 'description', LIMITS.description, errors)
  if (errors.length > 0) return { ok: false, errors }

  const fields: Record<string, FieldValue> = {
    ...(tryMeta(source).name === undefined ? {} : { name }),
    ...(newDescription === undefined ? {} : { description: newDescription }),
  }
  return { ok: true, value: { name, content: applyEdit(source, fields) } }
}
