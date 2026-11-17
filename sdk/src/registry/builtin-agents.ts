import type { AgentSpec } from './agents.ts'
import { BUILTIN_SUBAGENTS } from '../generator/spec.ts'
import { READ_ONLY_TOOLS } from './agents.ts'

function builtin(name: string, description: string, note: string): AgentSpec {
  const subagentType = BUILTIN_SUBAGENTS[name]
  return {
    name,
    description,
    group: 'builtin',
    note,
    buildPrompt: (task) => `Use the ${subagentType} subagent (subagent_type "${subagentType}") for this task: ${task}`,
    overrides: { allowedTools: READ_ONLY_TOOLS, subagents: [] },
  }
}

const SANDBOX = 'Burada salt okunur çalışır: bu depoyu arayıp okuyabilir, başka bir şey yapamaz.'

/** Claude Code's own subagents that are useful inside the read-only sandbox. */
export const BUILTIN_AGENTS: readonly AgentSpec[] = [
  builtin('builtin-explore', 'Claude Code yerleşik Explore ajanı: depoda hızlı, salt okunur arama.', SANDBOX),
  builtin('builtin-general-purpose', 'Claude Code yerleşik genel amaçlı ajanı: araştırma ve çok adımlı sorular için.', `${SANDBOX} Kabuk, düzenleme ve web araçları yoktur.`),
  builtin('builtin-plan', 'Claude Code yerleşik Plan ajanı: uygulama planı hazırlar.', SANDBOX),
]

export interface UnavailableAgent {
  readonly name: string
  readonly reason: string
}

/** Claude Code subagents that need tools the sandbox removes, so running them here would be pointless. */
export const UNAVAILABLE_BUILTINS: readonly UnavailableAgent[] = [
  { name: 'web-fetch', reason: 'Yalnızca web sayfası getirir; sandbox içinde web erişimi kapalıdır.' },
  { name: 'claude-code-guide', reason: 'Web ve kabuk kullanır; ikisi de sandbox içinde kapalıdır.' },
  { name: 'statusline-setup', reason: 'Claude Code ayarlarınızı düzenler; salt okunur sandbox bunu asla yapmamalıdır.' },
]
