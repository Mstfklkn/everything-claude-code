export interface Described {
  readonly name: string
  readonly description: string
  /** Agents this one delegates to (only agents have any). */
  readonly delegates?: readonly string[]
}

export interface Overlap {
  readonly name: string
  readonly score: number
}

/** Words that appear in nearly every description and say nothing about the job. */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'use', 'used', 'when', 'this', 'that', 'from', 'into', 'any', 'all', 'your',
  'proactively', 'automatically', 'agent', 'specialist', 'expert', 'skill', 'command', 'code',
])

export const OVERLAP_THRESHOLD = 0.5

/** Crude plural and verb-ending stripping so "migrations" and "migration" compare equal. */
function stem(word: string): string {
  return word.replace(/(ing|ed|es|s)$/, (end) => (word.length - end.length >= 3 ? '' : end))
}

function words(text: string): Set<string> {
  const tokens = text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  return new Set(tokens.map(stem))
}

/** Jaccard similarity of the meaningful words of two texts, from 0 (nothing shared) to 1. */
export function similarity(a: string, b: string): number {
  const left = words(a)
  const right = words(b)
  const shared = [...left].filter((w) => right.has(w)).length
  const total = left.size + right.size - shared
  return total === 0 ? 0 : shared / total
}

/** The existing item whose description is closest to `description`, if it is close enough to matter. */
export function descriptionOverlap(description: string, existing: readonly Described[], selfName: string): Overlap | undefined {
  const best = existing
    .filter((item) => item.name !== selfName)
    .map((item) => ({ name: item.name, score: similarity(description, item.description) }))
    .sort((x, y) => y.score - x.score)[0]
  return best && best.score >= OVERLAP_THRESHOLD ? best : undefined
}
