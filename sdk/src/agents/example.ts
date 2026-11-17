import { runAgent } from '../lib/run-agent.ts'
import { createRegistry } from '../registry/agents.ts'

/** Read-only example: asks the repo's planner subagent for a plan. */
export function runExampleAgent(task: string): Promise<string> {
  const spec = createRegistry().get('planner')
  if (!spec) throw new Error('planner agent is not registered')
  return runAgent({ prompt: spec.buildPrompt(task) }, spec.overrides)
}
