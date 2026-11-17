const CONTEXT = 2
const MAX_LINES = 1500

type Op = { readonly op: ' ' | '-' | '+'; readonly line: string }

const splitLines = (text: string): string[] => (text === '' ? [] : text.replace(/\n$/, '').split('\n'))

/** Longest-common-subsequence walk over two line lists. */
function operations(a: readonly string[], b: readonly string[]): Op[] {
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }

  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) ops.push({ op: ' ', line: a[i++] }), j++
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) ops.push({ op: '-', line: a[i++] })
    else ops.push({ op: '+', line: b[j++] })
  }
  while (i < a.length) ops.push({ op: '-', line: a[i++] })
  while (j < b.length) ops.push({ op: '+', line: b[j++] })
  return ops
}

/**
 * A small line diff: `-` removed, `+` added, a few lines of context around each
 * change and `...` between distant changes. Empty when the texts are equal.
 */
export function lineDiff(before: string, after: string): string {
  if (before === after) return ''
  const a = splitLines(before)
  const b = splitLines(after)
  if (a.length > MAX_LINES || b.length > MAX_LINES) return `(too large to diff: ${a.length} lines became ${b.length})\n`

  const ops = operations(a, b)
  const keep = ops.map((_, index) => ops.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1).some((o) => o.op !== ' '))
  const out: string[] = []
  ops.forEach((o, index) => {
    if (keep[index]) out.push(`${o.op}${o.line}`)
    else if (out.length > 0 && out[out.length - 1] !== '...') out.push('...')
  })
  while (out[out.length - 1] === '...') out.pop()
  return `${out.join('\n')}\n`
}
