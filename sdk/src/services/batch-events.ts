import { isTerminal, type RunEvent, type RunStatus } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import type { BatchEvent, BatchStatus } from './batch-service.ts'
import type { RunService } from './run-service.ts'

export interface FollowedBatch {
  readonly runs: RunService
  /** The agent of each run, in the order of `runIds`. */
  readonly agents: readonly string[]
  readonly runIds: readonly string[]
  /** The batch's status now, for the final event. */
  readonly status: () => BatchStatus
}

/**
 * One event stream for the whole batch: every event of every run, tagged with its run and agent, then a final
 * `{ batch: true, status }` event once the last run has finished. Returns the function that stops it.
 */
export function followBatch(batch: FollowedBatch, listener: (event: BatchEvent) => void): () => void {
  let seq = 0
  let pending = batch.runIds.length
  let closed = false
  let finalSent = false
  const send = (type: RunEvent['type'], data: Readonly<Record<string, unknown>>): void => {
    if (!closed) listener({ seq: ++seq, type, data })
  }
  const sendFinal = (): void => {
    if (finalSent) return
    finalSent = true
    send('status', { batch: true, status: batch.status() })
  }

  // A run the store already dropped cannot be followed; it counts as finished.
  const unsubscribers: (() => void)[] = []
  batch.runIds.forEach((runId, i) => {
    try {
      unsubscribers.push(
        batch.runs.subscribe(runId, (event) => {
          send(event.type, { ...event.data, runId, agent: batch.agents[i] })
          if (event.type === 'status' && isTerminal(event.data.status as RunStatus) && --pending === 0) sendFinal()
        }),
      )
    } catch (error) {
      if (!(error instanceof ApiError && error.statusCode === 404)) throw error
      pending -= 1
    }
  })
  if (pending === 0) sendFinal()
  return () => {
    closed = true
    unsubscribers.forEach((unsubscribe) => unsubscribe())
  }
}
