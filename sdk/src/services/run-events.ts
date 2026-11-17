import type { LogFn } from '../lib/logger.ts'
import { isTerminal, type RunEvent, type RunRepository } from '../repositories/run-repo.ts'

export type RunListener = (event: RunEvent) => void

export interface RunEventBus {
  /** Stores an event and delivers it to live listeners. */
  emit(id: string, type: RunEvent['type'], data: RunEvent['data']): void
  /** Replays stored events, then (for active runs) delivers live ones. Returns an unsubscribe function. */
  subscribe(id: string, listener: RunListener): () => void
  /** Drops every listener of a run. */
  clear(id: string): void
  listenerCount(id: string): number
}

/**
 * Event fan-out for runs. Listener lists are replaced, never mutated in place.
 * A throwing listener is logged and isolated so it cannot break the run or other listeners.
 */
export function createRunEventBus(repo: RunRepository, log: LogFn): RunEventBus {
  const listeners = new Map<string, readonly RunListener[]>()

  const replace = (id: string, next: readonly RunListener[]): void => {
    if (next.length === 0) listeners.delete(id)
    else listeners.set(id, next)
  }

  return {
    emit(id, type, data) {
      const event = repo.appendEvent(id, type, data)
      for (const listener of listeners.get(id) ?? []) {
        try {
          listener(event)
        } catch (error) {
          log('error', 'run listener failed', {
            runId: id,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    },

    subscribe(id, listener) {
      repo.events(id).forEach(listener)

      const run = repo.get(id)
      if (!run || isTerminal(run.status)) return () => {}

      replace(id, [...(listeners.get(id) ?? []), listener])
      return () => replace(id, (listeners.get(id) ?? []).filter((l) => l !== listener))
    },

    clear: (id) => void listeners.delete(id),

    listenerCount: (id) => listeners.get(id)?.length ?? 0,
  }
}
