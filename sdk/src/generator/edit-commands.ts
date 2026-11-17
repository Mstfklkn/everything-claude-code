import fs from 'node:fs'

import type { ParsedGeneratorArgs } from './args.ts'
import { improveContent, newErrors } from './core.ts'
import { lineDiff } from './diff.ts'
import { planEdit } from './edit-plan.ts'
import { applyEdit } from './frontmatter-edit.ts'
import { readExisting, readItemText, tryMeta } from './existing.ts'
import { UsageError, type GeneratorDeps, type GeneratorIo } from './io.ts'
import { emit, failed, warningLines, type Outcome } from './outcome.ts'
import type { Kind } from './kinds.ts'
import { delegateProblems } from './lint.ts'

/** Shows the change, or writes it when asked. The file is re-read just before the atomic rename; a change in that last instant is not detected. */
function finish(kind: Kind, dir: string, name: string, before: string, after: string, write: boolean): Outcome {
  const file = kind.filePath(dir, name)
  if (before === after) {
    return { ok: true, errors: [], warnings: [], file, written: false, text: 'No changes: the file already looks like this.\n' }
  }
  const report = newErrors(kind, name, before, after)
  if (report.errors.length > 0) return failed(report.errors)

  const diff = lineDiff(before, after)
  const base = { ok: true, errors: [], warnings: report.warnings, file, content: after, diff } as const
  const warnings = warningLines(report.warnings)
  if (!write) return { ...base, written: false, text: `[preview] ${file}\n\n${diff}\n${warnings}Nothing written. Re-run with --write to save.\n` }

  if (fs.readFileSync(file, 'utf8') !== before) throw new Error(`${file} changed while it was being edited; run the command again`)
  kind.write({ dir, name, content: after, force: true })
  return { ...base, written: true, text: `${warnings}[written] ${file}\n` }
}

/** `edit <name>`: changes frontmatter fields and leaves the body and every other key as they are. */
export function editItem(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, io: GeneratorIo): number {
  const { options } = parsed
  const name = parsed.positionals[0]
  const before = readItemText(kind, dir, name)
  if (before === undefined) return emit(failed([`Not found: ${name}`]), options.json, io)

  const plan = planEdit(options, options.kind, tryMeta(before))
  const nameError = options.name === undefined ? [] : ['--name cannot be changed with edit']
  if (!plan.ok || nameError.length > 0) return emit(failed([...(plan.ok ? [] : plan.errors), ...nameError]), options.json, io)
  const delegates = plan.value.fields.delegates
  if (Array.isArray(delegates)) {
    const problems = delegateProblems(name, delegates, readExisting(kind, dir))
    if (problems.length > 0) return emit(failed(problems), options.json, io)
  }
  if (Object.keys(plan.value.fields).length === 0) throw new UsageError('edit needs at least one change, for example --description, --model, --tools or --unset')

  return emit(finish(kind, dir, name, before, applyEdit(before, plan.value.fields), options.write), options.json, io)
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

  const before = readItemText(kind, dir, name)
  if (before === undefined) return emit(failed([`Not found: ${name}`]), options.json, io)

  const after = await improveContent({ kind, kindName: options.kind, name, before, request: options.ai, run: deps.ai, model: options.draftModel, language: options.lang })
  return emit(finish(kind, dir, name, before, after, options.write), options.json, io)
}
