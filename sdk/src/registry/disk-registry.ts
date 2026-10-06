import fs from 'node:fs'
import path from 'node:path'

import { RISKY_TOOLS } from '../generator/spec.ts'
import { parseAgentMarkdown } from '../subagents/load-md.ts'
import { CURATED_SPECS, READ_ONLY_TOOLS, type AgentRegistry, type AgentSpec } from './agents.ts'
import { BUILTIN_AGENTS } from './builtin-agents.ts'

export interface DiskRegistryOptions {
  /** The repository's agents/ directory. */
  readonly agentsDir: string
}

const BUILTIN_PREFIX = 'builtin-'

function noteFor(tools: readonly string[] | undefined): string | undefined {
  if (!tools || tools.length === 0) return 'Hiç araç bildirmiyor, yani tüm araçları devralırdı; burada salt okunur çalışır.'
  const risky = tools.filter((tool) => RISKY_TOOLS.includes(tool))
  return risky.length > 0 ? `${risky.join(', ')} araçlarını bildiriyor ama burada salt okunur çalışır; bunları kullanamaz.` : undefined
}

function repoSpec(name: string, content: string): AgentSpec {
  const { definition } = parseAgentMarkdown(content)
  const curated = CURATED_SPECS.find((spec) => spec.name === name)
  return {
    name,
    description: definition.description,
    group: 'repo',
    note: noteFor(definition.tools),
    buildPrompt: curated?.buildPrompt ?? ((task) => `Use the ${name} subagent for this task: ${task}`),
    overrides: { allowedTools: READ_ONLY_TOOLS, subagents: [name] },
  }
}

function readRepoSpecs(dir: string): AgentSpec[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -3))
    .filter((name) => !name.startsWith(BUILTIN_PREFIX))
    .sort()
    .flatMap((name) => {
      try {
        return [repoSpec(name, fs.readFileSync(path.join(dir, `${name}.md`), 'utf8'))]
      } catch {
        return [] // a broken file is not callable; the panel's validation shows why
      }
    })
}

/**
 * The agents callable through the API: every valid file in agents/ plus a few
 * Claude Code built-ins. The directory is read on every call, so new agents
 * appear without a restart. Every agent runs with the read-only tool set,
 * whatever its file declares.
 */
export function createDiskRegistry({ agentsDir }: DiskRegistryOptions): AgentRegistry {
  const list = (): readonly AgentSpec[] => [...readRepoSpecs(agentsDir), ...BUILTIN_AGENTS]
  return {
    list,
    get: (name) => list().find((spec) => spec.name === name),
  }
}
