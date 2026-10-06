import { scalar } from '../generator/render.ts'

export type FieldValue = string | boolean | readonly string[]

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)([\s\S]*)$/
const CONTROL = /[\u0000-\u001f\u007f]/

/** One `key: value` line, or undefined when the value means "remove the line". */
function serialize(key: string, value: FieldValue): string | undefined {
  if (typeof value === 'boolean') return value ? `${key}: true` : undefined
  if (typeof value === 'string') {
    if (CONTROL.test(value)) throw new Error(`${key} must be a single line without control characters`)
    return value.trim() === '' ? undefined : `${key}: ${scalar(value.trim())}`
  }
  if (value.some((item) => CONTROL.test(item))) throw new Error(`${key} items must be a single line`)
  const items = value.map((item) => item.trim()).filter(Boolean)
  return items.length === 0 ? undefined : `${key}: ${items.join(', ')}`
}

const keyIndex = (lines: readonly string[], key: string): number =>
  lines.findIndex((line) => line === `${key}:` || line.startsWith(`${key}: `) || line.startsWith(`${key}:\t`))

/** Replaces, removes or appends one frontmatter line. Throws for values that span several lines. */
function setLine(lines: readonly string[], key: string, value: FieldValue): readonly string[] {
  const next = serialize(key, value)
  const at = keyIndex(lines, key)

  if (at === -1) return next === undefined ? lines : [...lines, next]
  if (/^\s+\S/.test(lines[at + 1] ?? '')) throw new Error(`Cannot edit "${key}": its value spans multiple lines (multi-line YAML)`)
  return next === undefined ? lines.filter((_, i) => i !== at) : lines.map((line, i) => (i === at ? next : line))
}

const withEol = (text: string, eol: string): string => text.replace(/\r?\n/g, eol)

/**
 * Applies field changes to the frontmatter of a markdown file and optionally
 * replaces the body. Lines for other keys are kept as they are. Empty values
 * remove their line.
 */
export function applyEdit(content: string, fields: Readonly<Record<string, FieldValue>>, body?: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const match = content.match(FRONTMATTER)
  const original: readonly string[] = match ? match[1].split(/\r?\n/) : []
  const lines = Object.entries(fields).reduce((acc, [key, value]) => setLine(acc, key, value), original)

  if (!match) {
    if (lines.length === 0 && body === undefined) return content
    const text = body === undefined ? content : `${body.trim()}${eol}`
    return lines.length === 0 ? text : `---${eol}${lines.join(eol)}${eol}---${eol}${eol}${text}`
  }

  const head = `---${eol}${lines.join(eol)}${eol}---`
  if (body === undefined) return `${head}${match[2]}${match[3]}`
  return `${head}${eol}${eol}${withEol(body.trim(), eol)}${eol}`
}
