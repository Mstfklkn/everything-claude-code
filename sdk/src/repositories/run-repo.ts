export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export const TERMINAL_STATUSES: readonly RunStatus[] = ['succeeded', 'failed', 'cancelled']

export interface Run {
  readonly id: string
  readonly agent: string
  readonly task: string
  /** The model this run was asked to use instead of the agent's own. */
  readonly model?: string
  readonly status: RunStatus
  readonly result?: string
  readonly error?: string
  readonly createdAt: number
  readonly startedAt?: number
  readonly finishedAt?: number
}

/** A run without its (possibly large) result and error, with a shortened task. For lists. */
export type RunSummary = Omit<Run, 'result' | 'error'>

const SUMMARY_TASK_CHARS = 200

export function summarizeRun({ result: _result, error: _error, ...rest }: Run): RunSummary {
  return { ...rest, task: rest.task.length > SUMMARY_TASK_CHARS ? `${rest.task.slice(0, SUMMARY_TASK_CHARS)}…` : rest.task }
}

export interface RunEvent {
  readonly seq: number
  readonly type: 'status' | 'message'
  readonly data: Readonly<Record<string, unknown>>
}

export interface RunRepository {
  /** Stores a new run and returns the frozen record. */
  create(run: Run): Run
  get(id: string): Run | undefined
  /** Replaces the stored run with a new object; throws if the run is unknown. */
  update(id: string, patch: Partial<Omit<Run, 'id'>>): Run
  /** Newest first. */
  list(): readonly Run[]
  /** Appends an event with the next sequence number (starting at 1). */
  appendEvent(id: string, type: RunEvent['type'], data: RunEvent['data']): RunEvent
  events(id: string): readonly RunEvent[]
}

/** True once a run can no longer change status. */
export function isTerminal(status: RunStatus): boolean {
  return TERMINAL_STATUSES.includes(status)
}

export interface RunRepositoryOptions {
  /** Finished runs (and their events) beyond this many are dropped, oldest first. */
  readonly maxRuns?: number
}

const DEFAULT_MAX_RUNS = 200

/**
 * In-memory store. Every stored run is frozen; updates replace it with a new object.
 * Active runs are never pruned.
 */
export function createInMemoryRunRepository(options: RunRepositoryOptions = {}): RunRepository {
  const maxRuns = options.maxRuns ?? DEFAULT_MAX_RUNS
  const runs = new Map<string, Run>()
  const eventLog = new Map<string, readonly RunEvent[]>()

  const pruneOldestFinished = (): void => {
    const oldest = [...runs.values()]
      .filter((run) => isTerminal(run.status))
      .sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!oldest) return
    runs.delete(oldest.id)
    eventLog.delete(oldest.id)
  }

  const requireRun = (id: string): Run => {
    const run = runs.get(id)
    if (!run) throw new Error(`Run not found: ${id}`)
    return run
  }

  return {
    create(run) {
      if (runs.size >= maxRuns) pruneOldestFinished()
      const stored = Object.freeze({ ...run })
      runs.set(run.id, stored)
      eventLog.set(run.id, Object.freeze([]))
      return stored
    },

    get: (id) => runs.get(id),

    update(id, patch) {
      const updated = Object.freeze({ ...requireRun(id), ...patch })
      runs.set(id, updated)
      return updated
    },

    list: () => [...runs.values()].reverse().sort((a, b) => b.createdAt - a.createdAt),

    appendEvent(id, type, data) {
      requireRun(id)
      const existing = eventLog.get(id) ?? []
      const event: RunEvent = Object.freeze({ seq: existing.length + 1, type, data: Object.freeze({ ...data }) })
      eventLog.set(id, Object.freeze([...existing, event]))
      return event
    },

    events: (id) => eventLog.get(id) ?? [],
  }
}
