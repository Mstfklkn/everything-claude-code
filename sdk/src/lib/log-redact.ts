import { SECRET_PATTERNS } from './secret-patterns.ts'

const globally = (pattern: RegExp): RegExp => new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
// The shared list of secret shapes, plus what only shows up in logs: long hex strings, bearer values, JWTs, passwords inside URLs.
const PATTERNS: readonly RegExp[] = [...SECRET_PATTERNS.map(globally), /[0-9a-f]{32,}/gi, /Bearer\s+\S+/gi, /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g]
const URL_CREDENTIALS = /(:\/\/)[^\s/:@]+:[^\s/@]+@/g
const SENSITIVE_KEY = /token|password|passwd|secret|api[-_]?key|authorization|cookie|ticket|^key$|admin[-_]?key|shell[-_]?key/i
const MAX_DEPTH = 4
const MAX_STRING = 2000

/** Hides anything that looks like a key or token. */
export function redactText(text: string): string {
  return PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '••••'), text.replace(URL_CREDENTIALS, '$1••••@'))
}

function redactAny(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    const hidden = redactText(value)
    return hidden.length > MAX_STRING ? `${hidden.slice(0, MAX_STRING)}…` : hidden
  }
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return '[nested]'
  if (Array.isArray(value)) return value.map((item) => redactAny(item, depth + 1))
  return redactContext(value as Readonly<Record<string, unknown>>, depth + 1)
}

/** A copy of a log context with secret-looking keys hidden and every string cleaned. The input is not changed. */
export function redactContext(context: Readonly<Record<string, unknown>>, depth = 0): Record<string, unknown> {
  return Object.fromEntries(Object.entries(context).map(([key, value]) => [key, SENSITIVE_KEY.test(key) ? '••••' : redactAny(value, depth)]))
}
