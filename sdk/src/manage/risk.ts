import type { KindName } from '../generator/kinds.ts'
import { RISKY_TOOLS } from '../generator/spec.ts'
import { splitFrontmatter } from '../subagents/load-md.ts'

export const ALL_TOOLS = 'all tools (none declared)'

const toolsIn = (value: string | undefined): string[] => (value ?? '').split(',').map((t) => t.trim()).filter(Boolean)

/**
 * The risky powers a file grants: tools that write, run commands or use the
 * network, and (for agents) the inherit-everything case of declaring no tools.
 * Patterns such as `Bash(git:*)` count as their base tool.
 */
export function riskOf(kind: KindName, content: string): readonly string[] {
  let meta: Readonly<Record<string, string>> = {}
  try {
    meta = splitFrontmatter(content).meta
  } catch {
    // No frontmatter: nothing is declared.
  }
  const tools = toolsIn(kind === 'agent' ? meta.tools : meta['allowed-tools'])
  if (kind === 'agent' && tools.length === 0) return [ALL_TOOLS]
  return tools.filter((tool) => RISKY_TOOLS.includes(tool.split('(')[0]))
}
