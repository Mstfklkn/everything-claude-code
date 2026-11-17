export type Raw = Readonly<Record<string, unknown>>

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] }

export const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const CONTROL = /[\u0000-\u001f\u007f]/
const TEXT_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/ // newlines and tabs allowed

export const LIMITS = {
  name: 50,
  description: 600,
  role: 200,
  purpose: 600,
  hint: 100,
  item: 400,
  items: 15,
  outputFormat: 1000,
} as const

/** A required string on one line (it ends up in frontmatter or a sentence). */
export function singleLine(raw: Raw, key: string, max: number, errors: string[]): string {
  const value = raw[key]
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${key} is required and must be a non-empty string`)
    return ''
  }
  const trimmed = value.trim()
  if (CONTROL.test(trimmed)) errors.push(`${key} must be a single line without control characters`)
  if (trimmed.length > max) errors.push(`${key} must be at most ${max} characters`)
  return trimmed
}

/** An optional single-line string. */
export function optionalLine(raw: Raw, key: string, max: number, errors: string[]): string | undefined {
  return raw[key] === undefined ? undefined : singleLine(raw, key, max, errors) || undefined
}

/** A required free-text block (body text; newlines allowed). */
export function textBlock(raw: Raw, key: string, max: number, errors: string[]): string {
  const value = raw[key]
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${key} is required and must be a non-empty string`)
    return ''
  }
  const trimmed = value.trim()
  if (TEXT_CONTROL.test(trimmed)) errors.push(`${key} contains control characters`)
  if (trimmed.length > max) errors.push(`${key} must be at most ${max} characters`)
  return trimmed
}

/** The kebab-case name used as file or folder name. */
export function checkedName(raw: Raw, errors: string[]): string {
  const name = singleLine(raw, 'name', LIMITS.name, errors)
  if (name !== '' && !NAME_PATTERN.test(name)) {
    errors.push(`name must be lowercase kebab-case (letters, digits, single hyphens), got ${JSON.stringify(name)}`)
  }
  return name
}

export function list(raw: Raw, key: string, errors: string[]): readonly string[] {
  const value = raw[key]
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    errors.push(`${key} must be a list of strings`)
    return []
  }
  const items = value.map((item: string) => item.trim()).filter(Boolean)
  if (items.length > LIMITS.items) errors.push(`${key} may have at most ${LIMITS.items} items`)
  if (items.some((item) => item.length > LIMITS.item)) errors.push(`${key} items must be at most ${LIMITS.item} characters`)
  if (items.some((item) => TEXT_CONTROL.test(item))) errors.push(`${key} items contain control characters`)
  return items
}

export function oneOf(
  raw: Raw,
  key: string,
  allowed: readonly string[],
  fallback: string | undefined,
  errors: string[],
): string | undefined {
  const value = raw[key] ?? fallback
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !allowed.includes(value)) {
    errors.push(`${key} must be one of: ${allowed.join(', ')}`)
    return fallback
  }
  return value
}

/** A list of tool names, each of which must be known. Missing means none. */
export function toolList(raw: Raw, key: string, isKnown: (tool: string) => boolean, errors: string[]): readonly string[] {
  const value = raw[key]
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((t) => typeof t !== 'string')) {
    errors.push(`${key} must be a list of tool names`)
    return []
  }
  for (const tool of value.filter((t: string) => !isKnown(t))) errors.push(`Unknown tool: ${tool}`)
  return [...value]
}
