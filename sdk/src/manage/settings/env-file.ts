/** One line of an env file. Everything that is not `KEY=value` is kept as it is. */
export type EnvLine = { readonly kind: 'pair'; readonly key: string; readonly value: string; readonly raw: string } | { readonly kind: 'other'; readonly raw: string }

const PAIR = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/

function unquote(value: string): string {
  const quoted = /^(["'])(.*)\1$/.exec(value)
  return quoted ? quoted[2] : value
}

/** Splits env text into lines. Comments, blank lines and unknown keys survive a round trip. */
export function parseEnv(text: string): readonly EnvLine[] {
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  if (text === '') return []
  return body.split('\n').map((raw): EnvLine => {
    const match = PAIR.exec(raw)
    return match ? { kind: 'pair', key: match[1], value: unquote(match[2].trim()), raw } : { kind: 'other', raw }
  })
}

export function serializeEnv(lines: readonly EnvLine[]): string {
  return lines.length === 0 ? '' : `${lines.map((line) => line.raw).join('\n')}\n`
}

/** The last value of a key, as dotenv would read it. A commented-out line is not a value. */
export function getValue(lines: readonly EnvLine[], key: string): string | undefined {
  const pairs = lines.filter((line): line is Extract<EnvLine, { kind: 'pair' }> => line.kind === 'pair' && line.key === key)
  return pairs.length > 0 ? pairs[pairs.length - 1].value : undefined
}

/** Replaces the first line of the key, drops later duplicates, or appends the key. Never mutates its input. */
export function setValue(lines: readonly EnvLine[], key: string, value: string): readonly EnvLine[] {
  const next: EnvLine = { kind: 'pair', key, value, raw: `${key}=${value}` }
  const first = lines.findIndex((line) => line.kind === 'pair' && line.key === key)
  if (first === -1) return [...lines, next]
  return lines.flatMap((line, index) => (line.kind === 'pair' && line.key === key ? (index === first ? [next] : []) : [line]))
}

export function removeValue(lines: readonly EnvLine[], key: string): readonly EnvLine[] {
  return lines.filter((line) => !(line.kind === 'pair' && line.key === key))
}
