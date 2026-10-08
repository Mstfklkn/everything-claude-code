import { COLORS, EFFORTS, MODELS } from '../generator/spec.ts'
import type { KindName } from '../generator/kinds.ts'
import { ApiError } from '../server/errors.ts'
import type { FieldValue } from './frontmatter-edit.ts'

export type FieldType = 'text' | 'list' | 'bool' | 'choice'

export interface FieldDef {
  readonly key: string
  readonly label: string
  readonly type: FieldType
  readonly max?: number
  readonly choices?: readonly string[]
}

const DESCRIPTION: FieldDef = { key: 'description', label: 'Description', type: 'text', max: 1000 }
const MODEL: FieldDef = { key: 'model', label: 'Model', type: 'choice', choices: MODELS }
const ALLOWED_TOOLS: FieldDef = { key: 'allowed-tools', label: 'Pre-approved tools', type: 'list' }

/** The frontmatter keys the panel may change. Everything else stays as it is in the file. */
export const EDITABLE: Readonly<Record<KindName, readonly FieldDef[]>> = {
  agent: [
    DESCRIPTION,
    { key: 'tools', label: 'Tools', type: 'list' },
    MODEL,
    { key: 'color', label: 'Color', type: 'choice', choices: COLORS },
    { key: 'maxTurns', label: 'Max turns', type: 'text', max: 4 },
    { key: 'effort', label: 'Effort', type: 'choice', choices: EFFORTS },
    { key: 'skills', label: 'Skills', type: 'list' },
    { key: 'disallowedTools', label: 'Blocked tools', type: 'list' },
    { key: 'delegates', label: 'Delegates', type: 'list' },
  ],
  skill: [
    DESCRIPTION,
    ALLOWED_TOOLS,
    { key: 'disable-model-invocation', label: 'Only run when invoked by hand', type: 'bool' },
  ],
  command: [
    DESCRIPTION,
    { key: 'argument-hint', label: 'Argument hint', type: 'text', max: 100 },
    ALLOWED_TOOLS,
    MODEL,
  ],
}

export const MAX_BODY_CHARS = 200_000
const MAX_ITEM_CHARS = 100
const CONTROL = /[\u0000-\u001f\u007f]/
const BODY_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/

export interface EditRequest {
  readonly etag: string
  readonly fields: Readonly<Record<string, FieldValue>>
  readonly body?: string
  readonly confirmRisky: boolean
}

const bad = (message: string): never => {
  throw new ApiError(400, message)
}

function checkField(def: FieldDef, value: unknown): FieldValue {
  switch (def.type) {
    case 'bool':
      return typeof value === 'boolean' ? value : bad(`${def.key} must be true or false`)
    case 'list':
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return bad(`${def.key} must be a list of strings`)
      if (value.some((v: string) => v.length > MAX_ITEM_CHARS || CONTROL.test(v) || v.includes(','))) {
        return bad(`${def.key} items must be short single-line values without commas`)
      }
      return value as string[]
    default:
      return checkText(def, value)
  }
}

function checkText(def: FieldDef, value: unknown): string {
  if (typeof value !== 'string') return bad(`${def.key} must be a string`)
  if (CONTROL.test(value)) return bad(`${def.key} must be a single line without control characters`)
  if (value.length > (def.max ?? 1000)) return bad(`${def.key} must be at most ${def.max ?? 1000} characters`)
  const allowed = def.type === 'choice' && value !== '' && !def.choices?.includes(value) && !value.startsWith('claude-') && !(def.key === 'effort' && /^\d+$/.test(value))
  return allowed ? bad(`${def.key} must be one of: ${def.choices?.join(', ')}`) : value
}

/** Validates an untrusted edit request. Throws ApiError(400) for anything malformed. */
export function parseEdit(kind: KindName, input: unknown): EditRequest {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return bad('Body must be a JSON object')
  const raw = input as Record<string, unknown>
  if (typeof raw.etag !== 'string' || raw.etag === '') return bad('"etag" is required')

  const defs = EDITABLE[kind]
  const rawFields = raw.fields ?? {}
  if (typeof rawFields !== 'object' || rawFields === null || Array.isArray(rawFields)) return bad('"fields" must be an object')

  const fields = Object.fromEntries(
    Object.entries(rawFields).map(([key, value]) => {
      const def = defs.find((d) => d.key === key)
      return def ? [key, checkField(def, value)] : bad(`Unknown field: ${key}`)
    }),
  )

  const { body } = raw
  if (body !== undefined && (typeof body !== 'string' || body.length > MAX_BODY_CHARS || BODY_CONTROL.test(body.replace(/\r\n/g, '\n')))) {
    return bad(`"body" must be text of at most ${MAX_BODY_CHARS} characters without control characters`)
  }
  return { etag: raw.etag, fields, body: body as string | undefined, confirmRisky: raw.confirmRisky === true }
}

/** Reads the editable fields out of parsed frontmatter, with missing values as empty. */
export function readFields(kind: KindName, meta: Readonly<Record<string, string>>): Readonly<Record<string, string | boolean | string[]>> {
  return Object.fromEntries(
    EDITABLE[kind].map((def) => {
      const value = meta[def.key] ?? ''
      if (def.type === 'bool') return [def.key, value === 'true']
      if (def.type === 'list') return [def.key, value.split(',').map((v) => v.trim()).filter(Boolean)]
      return [def.key, value]
    }),
  )
}
