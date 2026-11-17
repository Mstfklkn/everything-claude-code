import type { FieldValue } from './frontmatter-edit.ts'
import { COLORS, EFFORTS, MAX_DELEGATES, MAX_TURNS_LIMIT, TOOL_PRESETS, checkedModel, isKnownTool, isRiskyTool, type ToolPreset } from './spec.ts'
import { LIMITS, NAME_PATTERN, singleLine, oneOf, optionalLine, type Result } from './fields.ts'
import type { GeneratorOptions } from './args.ts'
import type { KindName } from './kinds.ts'

type Fields = Record<string, FieldValue>

/** The frontmatter key each kind uses for its tool list. */
const TOOLS_KEY: Readonly<Record<KindName, string>> = { agent: 'tools', skill: 'allowed-tools', command: 'allowed-tools' }

/** Fields that may be removed with --unset. Description and an agent's tools must stay. */
const UNSETTABLE: Readonly<Record<KindName, readonly string[]>> = {
  agent: ['model', 'color', 'disallowedTools', 'maxTurns', 'skills', 'effort', 'delegates'],
  skill: ['allowed-tools', 'disable-model-invocation'],
  command: ['argument-hint', 'allowed-tools', 'model'],
}

const AGENT_ONLY: readonly (readonly [keyof GeneratorOptions, string])[] = [
  ['color', '--color'], ['maxTurns', '--max-turns'], ['effort', '--effort'], ['disallowTools', '--disallow-tools'],
]
const NOT_EDITABLE: readonly (readonly [keyof GeneratorOptions, string])[] = [
  ['role', '--role'], ['purpose', '--purpose'], ['output', '--output'],
  ['process', '--step'], ['rules', '--rule'], ['responsibilities', '--responsibility'], ['whenToUse', '--when'],
]

const has = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== undefined && value !== false)

const csv = (value: string): string[] => value.split(',').map((t) => t.trim()).filter(Boolean)

function toolFlag(value: string, kind: KindName, errors: string[]): readonly string[] {
  const tools = value in TOOL_PRESETS ? [...TOOL_PRESETS[value as ToolPreset]] : csv(value)
  if (tools.length === 0) errors.push(kind === 'agent' ? '--tools needs at least one tool; an agent with none would get every tool' : '--tools needs at least one tool (use --unset allowed-tools to remove them)')
  for (const tool of tools.filter((t) => !isKnownTool(t))) errors.push(`Unknown tool: ${tool}`)
  return tools
}

function wrongKind(options: GeneratorOptions, kind: KindName, errors: string[]): void {
  if (kind !== 'agent') {
    for (const [key, flag] of AGENT_ONLY) if (has(options[key])) errors.push(`${flag} applies to agents only`)
    if (options.skills.length > 0) errors.push('--skill applies to agents only')
    if (options.delegates.length > 0) errors.push('--delegate applies to agents only')
  }
  if (kind === 'agent' && options.disableModelInvocation) errors.push('--disable-model-invocation applies to skills only')
  if (kind !== 'command' && options.argumentHint !== undefined) errors.push('--argument-hint applies to commands only')
  if (kind === 'skill' && options.model !== undefined) errors.push('--model applies to agents and commands only')
  for (const [key, flag] of NOT_EDITABLE) if (has(options[key])) errors.push(`${flag} cannot be changed with edit; use improve, or new --force to rewrite the file`)
}

function agentFields(options: GeneratorOptions, errors: string[]): Fields {
  const fields: Fields = {}
  if (options.color !== undefined) fields.color = oneOf({ color: options.color }, 'color', COLORS, undefined, errors) ?? ''
  if (options.effort !== undefined) fields.effort = oneOf({ effort: options.effort }, 'effort', EFFORTS, undefined, errors) ?? ''
  if (options.maxTurns !== undefined) {
    const turns = Number(options.maxTurns)
    if (/^\d+$/.test(options.maxTurns) && turns >= 1 && turns <= MAX_TURNS_LIMIT) fields.maxTurns = String(turns)
    else errors.push(`maxTurns must be a whole number from 1 to ${MAX_TURNS_LIMIT}`)
  }
  if (options.disallowTools !== undefined) {
    const denied = csv(options.disallowTools)
    for (const tool of denied.filter((t) => !isKnownTool(t))) errors.push(`Unknown tool: ${tool}`)
    fields.disallowedTools = denied
  }
  if (options.skills.length > 0) {
    for (const name of options.skills.filter((s) => !NAME_PATTERN.test(s))) errors.push(`skills entries must be kebab-case skill names, got ${JSON.stringify(name)}`)
    fields.skills = options.skills
  }
  if (options.delegates.length > 0) {
    for (const name of options.delegates.filter((s) => !NAME_PATTERN.test(s))) errors.push(`delegates entries must be kebab-case agent names, got ${JSON.stringify(name)}`)
    if (new Set(options.delegates).size !== options.delegates.length) errors.push('delegates has duplicate entries')
    if (options.delegates.length > MAX_DELEGATES) errors.push(`delegates may have at most ${MAX_DELEGATES} entries`)
    fields.delegates = options.delegates
  }
  return fields
}

function unsetFields(options: GeneratorOptions, kind: KindName, fields: Fields, errors: string[]): Fields {
  const removed: Fields = {}
  for (const key of options.unset) {
    if (kind === 'agent' && key === 'tools') errors.push('Cannot unset tools: an agent with no tools gets every tool')
    else if (!UNSETTABLE[kind].includes(key)) errors.push(`Cannot unset "${key}" on a ${kind}; allowed: ${UNSETTABLE[kind].join(', ')}`)
    else if (key in fields) errors.push(`"${key}" is both set and unset`)
    else removed[key] = ''
  }
  return removed
}

const listOf = (value: FieldValue | undefined): string[] => (Array.isArray(value) ? [...value] : [])

/** Risky tools the agent could use after the change that its deny-list blocked before. */
function unblockedRiskyTools(next: Fields, meta: Readonly<Record<string, string>>): string[] {
  if (!('disallowedTools' in next)) return []
  const blocked = csv(meta.disallowedTools ?? '').filter(isRiskyTool)
  const stillBlocked = listOf(next.disallowedTools)
  const granted = 'tools' in next ? listOf(next.tools) : csv(meta.tools ?? '')
  // With no tools line the agent inherits everything, so any freed tool is usable.
  return blocked.filter((tool) => !stillBlocked.includes(tool) && (granted.length === 0 || granted.includes(tool)))
}

export interface EditPlan {
  /** Frontmatter changes; an empty string removes the line. */
  readonly fields: Readonly<Record<string, FieldValue>>
}

/**
 * Turns the edit flags into frontmatter changes for one kind, reporting every
 * problem at once. Risky tools the file does not already have need `allowRisky`.
 */
export function planEdit(options: GeneratorOptions, kind: KindName, currentMeta: Readonly<Record<string, string>>): Result<EditPlan> {
  const errors: string[] = []
  wrongKind(options, kind, errors)

  const fields: Fields = kind === 'agent' ? agentFields(options, errors) : {}
  const description = optionalLine({ description: options.description }, 'description', LIMITS.description, errors)
  if (description !== undefined) fields.description = description
  if (options.model !== undefined && kind !== 'skill') fields.model = checkedModel({ model: options.model }, undefined, errors) ?? ''
  if (options.argumentHint !== undefined && kind === 'command') fields['argument-hint'] = singleLine({ h: options.argumentHint }, 'h', LIMITS.hint, errors)
  if (options.disableModelInvocation && kind === 'skill') fields['disable-model-invocation'] = true

  if (options.tools !== undefined) {
    const tools = toolFlag(options.tools, kind, errors)
    const before = csv(currentMeta[TOOLS_KEY[kind]] ?? '')
    const granted = tools.filter((t) => isRiskyTool(t) && !before.includes(t))
    if (granted.length > 0 && !options.allowRisky) errors.push(`Risky tools need --allow-risky-tools: ${granted.join(', ')}`)
    fields[TOOLS_KEY[kind]] = tools
  }

  const merged: Fields = { ...fields, ...unsetFields(options, kind, fields, errors) }
  const freed = kind === 'agent' ? unblockedRiskyTools(merged, currentMeta) : []
  if (freed.length > 0 && !options.allowRisky) errors.push(`Risky tools need --allow-risky-tools: ${freed.join(', ')} would no longer be blocked by disallowedTools`)

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { fields: merged } }
}
