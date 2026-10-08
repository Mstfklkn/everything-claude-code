import type { KindName } from '../generator/kinds.ts'
import { isRiskyTool } from '../generator/spec.ts'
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
  return tools.filter(isRiskyTool)
}

const listOf = (value: string | undefined): string[] => (value ?? '').split(',').map((t) => t.trim()).filter(Boolean)

/**
 * Risky tools that an agent's deny-list blocked before an edit and no longer blocks after it
 * (and that the agent can actually use). Removing a block grants the tool just as adding it does.
 */
export function unblockedRisks(content: string, next: string): string[] {
  const metaOf = (text: string): Readonly<Record<string, string>> => {
    try {
      return splitFrontmatter(text).meta
    } catch {
      return {}
    }
  }
  const before = metaOf(content)
  const after = metaOf(next)
  const stillBlocked = listOf(after.disallowedTools)
  const base = (tool: string): string => tool.split('(')[0]
  const tools = listOf(after.tools).map(base)
  return listOf(before.disallowedTools)
    .filter(isRiskyTool)
    .filter((tool) => !stillBlocked.includes(tool) && (tools.length === 0 || tools.includes(tool)))
    .map((tool) => `${tool} (artık engellenmiyor)`)
}
