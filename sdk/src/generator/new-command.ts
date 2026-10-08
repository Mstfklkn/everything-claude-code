import fs from 'node:fs'

import { draftWithAi } from './ai.ts'
import type { GeneratorOptions, ParsedGeneratorArgs } from './args.ts'
import { lineDiff } from './diff.ts'
import { planEdit } from './edit-plan.ts'
import { checkedName } from './fields.ts'
import { applyEdit, type FieldValue } from './frontmatter-edit.ts'
import { readExisting, readItemText, tryMeta } from './existing.ts'
import { delegateProblems } from './lint.ts'
import { UsageError, type GeneratorDeps, type GeneratorIo } from './io.ts'
import type { Kind } from './kinds.ts'
import { emit, failed, warningLines, type Outcome } from './outcome.ts'
import { descriptionOverlap, type Described } from './similarity.ts'
import { isRiskyTool, TOOL_PRESETS, type ToolPreset } from './spec.ts'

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
          delegates: o.delegates,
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
    return kind.lint(validated.value as never, { allowRiskyTools: true, existingNames }).errors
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
  const draft = await draftWithAi({
    description: options.ai,
    kind: options.kind,
    toolPreset: preset,
    run: deps.ai,
    existing,
    language: options.lang,
    model: options.draftModel,
    check: draftCheck(options, kind, options.force ? [] : existing.map((item) => item.name)),
  })
  return mergeDraft(draft, options)
}

/** With --force, shows what the new text does to the file it replaces. */
function replacementDiff(kind: Kind, dir: string, name: string, content: string): string {
  const old = readItemText(kind, dir, name)
  if (old === undefined) return ''
  const diff = lineDiff(old, content)
  return diff === '' ? '[diff] identical to the existing file\n' : `[diff] replaces the existing file:\n${diff}\n`
}

interface Prepared {
  readonly name: string
  readonly content: string
  readonly warnings: readonly string[]
}

/** Previews the file, or saves it. Everything that can fail has already been checked. */
function save(kind: Kind, dir: string, options: GeneratorOptions, { name, content, warnings }: Prepared): Outcome {
  const file = kind.filePath(dir, name)
  const diff = options.force ? replacementDiff(kind, dir, name, content) : ''
  const base = { ok: true, errors: [], warnings, file, content } as const
  const lines = warningLines(warnings)
  if (!options.write) {
    return { ...base, written: false, text: `[preview] ${file}\n\n${content}\n${diff}${lines}Nothing written. Re-run with --write to save.\n` }
  }
  const written = kind.write({ dir, name, content, force: options.force })
  return { ...base, file: written, written: true, text: `${lines}[written] ${written}\n` }
}

function createItem(options: GeneratorOptions, kind: Kind, input: Record<string, unknown>, dir: string, existing: readonly Described[]): Outcome {
  const validated = kind.validate(input)
  if (!validated.ok) return failed(validated.errors)

  const spec = validated.value as never
  const existingNames = options.force ? [] : existing.map((item) => item.name)
  const report = kind.lint(spec, { allowRiskyTools: options.allowRisky, existingNames, existing })
  if (report.errors.length > 0) return failed(report.errors)

  return save(kind, dir, options, { name: validated.value.name, content: kind.render(spec), warnings: report.warnings })
}

/** Risky tools a file grants, or "every tool" for an agent that declares none. */
function riskyPowers(kind: GeneratorOptions['kind'], meta: Readonly<Record<string, string>>): string[] {
  const tools = (kind === 'agent' ? meta.tools : meta['allowed-tools'])?.split(',').map((t) => t.trim()).filter(Boolean) ?? []
  if (kind === 'agent' && tools.length === 0) return ['every tool (none declared; set --tools)']
  return tools.filter(isRiskyTool)
}

/** `new --like <name> --name <copy>`: copies an existing item, keeping its body; other flags override its fields. */
function forkItem(options: GeneratorOptions, kind: Kind, dir: string, existing: readonly Described[]): Outcome {
  if (options.name === undefined) throw new UsageError('--like needs --name for the copy')
  if (options.ai !== undefined || options.from !== undefined) throw new UsageError('--like cannot be combined with --ai or --from')
  const source = readItemText(kind, dir, options.like ?? '')
  if (source === undefined) return failed([`Not found: ${options.like}`])

  const errors: string[] = []
  const name = checkedName({ name: options.name }, errors)
  const meta = tryMeta(source)
  const plan = planEdit(options, options.kind, meta)
  if (!plan.ok) errors.push(...plan.errors)
  if (errors.length > 0 || !plan.ok) return failed(errors)

  const fields: Record<string, FieldValue> = { ...plan.value.fields, ...(meta.name === undefined ? {} : { name }) }
  const content = applyEdit(source, fields)
  const taken = options.force ? [] : existing.map((item) => item.name)
  if (taken.includes(name)) return failed([`"${name}" already exists`])

  const report = kind.lintFile(name, content)
  const delegates = (tryMeta(content).delegates ?? '').split(',').map((d) => d.trim()).filter(Boolean)
  const delegateErrors = options.kind === 'agent' ? delegateProblems(name, delegates, existing) : []
  if (delegateErrors.length > 0) return failed(delegateErrors)
  const risky = riskyPowers(options.kind, tryMeta(content))
  if (risky.length > 0 && !options.allowRisky) return failed([`Risky tools need --allow-risky-tools: ${risky.join(', ')}`])
  if (report.errors.length > 0) return failed(report.errors)
  const description = tryMeta(content).description ?? ''
  const overlap = descriptionOverlap(description, existing, name)
  const warnings = [...report.warnings, ...(overlap ? [`Description overlaps with existing "${overlap.name}" (${Math.round(overlap.score * 100)}% of its key words); consider giving the copy its own --description`] : [])]
  return save(kind, dir, options, { name, content, warnings })
}

/** `new`: from flags, a JSON file, a model draft (--ai) or a copy of another item (--like). */
export async function newItem(parsed: ParsedGeneratorArgs, kind: Kind, dir: string, deps: GeneratorDeps, io: GeneratorIo): Promise<number> {
  const { options } = parsed
  const existing = readExisting(kind, dir)
  const outcome =
    options.like === undefined
      ? createItem(options, kind, await buildInput(options, deps, kind, existing), dir, existing)
      : forkItem(options, kind, dir, existing)
  return emit(outcome, options.json, io)
}
