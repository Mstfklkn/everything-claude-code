import type { Run } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import type { TeamRuns } from './runner.ts'

const MAX_START_TRIES = 600

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface AgentRunnerDeps {
  readonly runs: TeamRuns
  /** Wait between tries to start a run while all slots are busy. */
  readonly retryDelayMs: number
  readonly now: () => number
}

export interface AgentRunner {
  /** One agent run to the end; the run is cancelled if the signal aborts. Never throws for a failed run. */
  runAgent(agent: string, prompt: string, signal?: AbortSignal, onStart?: (id: string) => void): Promise<Run>
  /** A failed run made up for an error that happened before or around a run. */
  failedAnswer(error: unknown): Run
}

/** Runs one agent at a time on whatever `runs` is (this process's service, or the API), waiting while it has no free slot. */
export function createAgentRunner(deps: AgentRunnerDeps): AgentRunner {
  const { runs, retryDelayMs, now } = deps

  /** Starts a run, waiting while the service has no free slot. */
  const startRun = async (agent: string, prompt: string, signal?: AbortSignal): Promise<Run> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await runs.start(agent, prompt)
      } catch (error) {
        const busy = error instanceof ApiError && error.statusCode === 429
        if (!busy || attempt >= MAX_START_TRIES || signal?.aborted) throw error
        await sleep(retryDelayMs)
      }
    }
  }

  return {
    async runAgent(agent, prompt, signal, onStart) {
      const started = await startRun(agent, prompt, signal)
      onStart?.(started.id)
      const cancel = () => {
        // The run may have finished already (or the API gone); either way there is nothing left to cancel.
        Promise.resolve()
          .then(() => runs.cancel(started.id))
          .catch(() => undefined)
      }
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) cancel()
      try {
        return await runs.wait(started.id)
      } finally {
        signal?.removeEventListener('abort', cancel)
      }
    },

    failedAnswer: (error) => ({
      id: '',
      agent: '',
      task: '',
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      createdAt: now(),
    }),
  }
}
