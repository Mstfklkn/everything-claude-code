import { ClientError, type AgentClient } from '../client/client.ts'
import { DEFAULT_OPTIONS } from '../config/defaults.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import { isTerminal, type Run } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import type { TeamRuns } from './runner.ts'

export interface RemoteRunsOptions {
  readonly client: AgentClient
  /** Only for the budget of each agent; the API runs them. */
  readonly registry: AgentRegistry
  /** How often an unfinished run is looked at. Default 1 second. */
  readonly pollMs?: number
  /** Failed looks in a row before the API is taken to be gone. Default 5. */
  readonly maxMisses?: number
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

/** The team runner's runs, every one of them asynchronous because the API is across the network. */
export interface RemoteRuns extends TeamRuns {
  start(agent: string, task: string): Promise<Run>
  cancel(id: string): Promise<void>
}

/** The most one run of an agent can spend, from its own file (the same figure the API enforces). Throws ApiError 404 for an unknown agent. */
export function costCeilingFor(registry: AgentRegistry, agent: string): number {
  const spec = registry.get(agent)
  if (!spec) throw new ApiError(404, `Unknown agent: ${agent}`)
  return spec.overrides.maxBudgetUsd ?? DEFAULT_OPTIONS.maxBudgetUsd
}

const nap = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Lets the team runner run its agents on the API process instead of in a service of its own, so the limits of runs at
 * once and in line, and the history of runs, live in one place. A full queue (429) comes back as the ApiError the runner
 * already knows how to wait out; an API that stops answering ends the wait with a failed run, not a hang.
 */
export function createRemoteRuns(options: RemoteRunsOptions): RemoteRuns {
  const { client, registry } = options
  const pollMs = options.pollMs ?? 1000
  const maxMisses = options.maxMisses ?? 5
  const sleep = options.sleep ?? nap
  const now = options.now ?? Date.now

  return {
    async start(agent, task) {
      try {
        return await client.startRun(agent, task)
      } catch (error) {
        if (error instanceof ClientError && error.status >= 400 && error.status < 500) throw new ApiError(error.status, error.message)
        throw error
      }
    },

    async wait(id) {
      for (let misses = 0; ; ) {
        try {
          const run = await client.getRun(id)
          misses = 0
          if (isTerminal(run.status)) return run
        } catch (error) {
          misses += 1
          if (misses >= maxMisses) return failed(id, `The agent API stopped answering: ${error instanceof Error ? error.message : String(error)}`, now())
        }
        await sleep(pollMs)
      }
    },

    async cancel(id) {
      await client.cancelRun(id)
    },

    costCeilingUsd: (agent) => costCeilingFor(registry, agent),
  }
}

const failed = (id: string, error: string, at: number): Run => ({ id, agent: '', task: '', status: 'failed', error, createdAt: at })
