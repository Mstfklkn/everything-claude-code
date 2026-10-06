import {
  LIMITS,
  checkedName,
  list,
  oneOf,
  optionalLine,
  singleLine,
  textBlock,
  toolList,
  type Raw,
  type Result,
} from './fields.ts'
import { KNOWN_TOOLS, MODELS } from './spec.ts'

export interface SkillSpec {
  readonly name: string
  readonly description: string
  readonly purpose: string
  readonly whenToUse: readonly string[]
  readonly steps: readonly string[]
  readonly rules: readonly string[]
  /** Tools pre-approved while the skill runs (no permission prompt). */
  readonly allowedTools: readonly string[]
  readonly disableModelInvocation: boolean
}

export interface CommandSpec {
  readonly name: string
  readonly description: string
  readonly purpose: string
  readonly argumentHint?: string
  readonly steps: readonly string[]
  readonly rules: readonly string[]
  readonly allowedTools: readonly string[]
  readonly model?: string
}

const asObject = (input: unknown): Raw | undefined =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Raw) : undefined

const freezeLists = <T extends { steps: readonly string[]; rules: readonly string[]; allowedTools: readonly string[] }>(
  spec: T,
): T => Object.freeze({
  ...spec,
  steps: Object.freeze([...spec.steps]),
  rules: Object.freeze([...spec.rules]),
  allowedTools: Object.freeze([...spec.allowedTools]),
})

function booleanFlag(raw: Raw, key: string, errors: string[]): boolean {
  const value = raw[key]
  if (value === undefined) return false
  if (typeof value !== 'boolean') errors.push(`${key} must be true or false`)
  return value === true
}

/** Validates untrusted input for a skill and returns a normalised, frozen spec. */
export function validateSkillSpec(input: unknown): Result<SkillSpec> {
  const raw = asObject(input)
  if (!raw) return { ok: false, errors: ['Spec must be a JSON object'] }
  const errors: string[] = []

  const spec: SkillSpec = {
    name: checkedName(raw, errors),
    description: singleLine(raw, 'description', LIMITS.description, errors),
    purpose: textBlock(raw, 'purpose', LIMITS.purpose, errors),
    whenToUse: list(raw, 'whenToUse', errors),
    steps: list(raw, 'steps', errors),
    rules: list(raw, 'rules', errors),
    allowedTools: toolList(raw, 'allowedTools', KNOWN_TOOLS, errors),
    disableModelInvocation: booleanFlag(raw, 'disableModelInvocation', errors),
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: Object.freeze({ ...freezeLists(spec), whenToUse: Object.freeze([...spec.whenToUse]) }) }
}

/** Validates untrusted input for a slash command and returns a normalised, frozen spec. */
export function validateCommandSpec(input: unknown): Result<CommandSpec> {
  const raw = asObject(input)
  if (!raw) return { ok: false, errors: ['Spec must be a JSON object'] }
  const errors: string[] = []

  const spec: CommandSpec = {
    name: checkedName(raw, errors),
    description: singleLine(raw, 'description', LIMITS.description, errors),
    purpose: textBlock(raw, 'purpose', LIMITS.purpose, errors),
    argumentHint: optionalLine(raw, 'argumentHint', LIMITS.hint, errors),
    steps: list(raw, 'steps', errors),
    rules: list(raw, 'rules', errors),
    allowedTools: toolList(raw, 'allowedTools', KNOWN_TOOLS, errors),
    model: oneOf(raw, 'model', MODELS, undefined, errors),
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: freezeLists(spec) }
}
