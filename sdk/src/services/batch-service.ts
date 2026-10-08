import { randomUUID } from 'node:crypto'

import { isTerminal, type Run, type RunEvent, type RunStatus } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import type { RunService } from './run-service.ts'

/** Most runs one batch may start. The queue and concurrency limits still apply to them. */
export const MAX_BATCH_ITEMS = 8
// Kept in step with the run store (200 runs): 25 batches of up to 8 runs.
const DEFAULT_MAX_BATCHES = 25
export const DEFAULT_MAX_BATCH_COST_USD = 8

export interface BatchItemInput {
  readonly agent: string
  readonly task: string
}

export interface BatchItem {
  readonly agent: string
  readonly task: string
  readonly runId: string
  readonly status: RunStatus
  readonly result?: string
  readonly error?: string
}

export type BatchStatus = 'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled'

export interface Batch {
  readonly id: string
  readonly createdAt: number
  readonly status: BatchStatus
  readonly items: readonly BatchItem[]
}

/** A run event tagged with its run and agent, or the final `{ batch: true, status }` event. */
export interface BatchEvent {
  readonly seq: number
  readonly type: RunEvent['type']
  readonly data: Readonly<Record<string, unknown>>
}

export interface BatchService {
  /** Starts every item as its own run. All or nothing: if one cannot start, the others are cancelled. */
  start(items: unknown): Batch
  get(id: string): Batch
  list(): readonly Batch[]
  /** Cancels every run of the batch that is still queued or running. */
  cancel(id: string): Batch
  /** Resolves once every run has reached a terminal state. */
  wait(id: string): Promise<Batch>
  subscribe(id: string, listener: (event: BatchEvent) => void): () => void
}

export interface BatchServiceDeps {
  readonly runs: RunService
  readonly maxBatches?: number
  /** Largest worst-case cost of one batch, in USD (the sum of its runs' budget caps). Default 8. */
  readonly maxCostUsd?: number
  readonly now?: () => number
  readonly newId?: () => string
}

interface Stored {
  readonly id: string
  readonly createdAt: number
  readonly entries: readonly BatchItemInput[]
  readonly runIds: readonly string[]
}

const bad = (message: string): never => {
  throw new ApiError(400, message)
}

function parseItems(input: unknown): BatchItemInput[] {
  if (!Array.isArray(input) || input.length === 0) return bad('"items" must be a non-empty list')
  if (input.length > MAX_BATCH_ITEMS) return bad(`A batch may have at most ${MAX_BATCH_ITEMS} items`)
  return input.map((item): BatchItemInput => {
    const { agent, task } = (typeof item === 'object' && item !== null ? item : {}) as { agent?: unknown; task?: unknown }
    if (typeof agent !== 'string' || agent === '') return bad('Each item needs an "agent" name')
    if (typeof task !== 'string' || task.trim() === '') return bad('Each item needs a non-empty "task"')
    return { agent, task }
  })
}

/** The batch's state from its runs: running while any is active, then by how many succeeded. */
export function batchStatus(statuses: readonly RunStatus[]): BatchStatus {
  if (statuses.some((s) => !isTerminal(s))) return statuses.some((s) => s === 'running') ? 'running' : 'queued'
  const succeeded = statuses.filter((s) => s === 'succeeded').length
  if (succeeded === statuses.length) return 'succeeded'
  if (succeeded > 0) return 'partial'
  return statuses.every((s) => s === 'cancelled') ? 'cancelled' : 'failed'
}

/** Groups runs started together: one request, one status, one cancel, one event stream. */
export function createBatchService(deps: BatchServiceDeps): BatchService {
  const { runs } = deps
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES
  const maxCostUsd = deps.maxCostUsd ?? DEFAULT_MAX_BATCH_COST_USD
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  // Bookkeeping only: records are replaced, never edited.
  let stored: readonly Stored[] = []

  const find = (id: string): Stored => stored.find((b) => b.id === id) ?? bad404(id)
  const bad404 = (id: string): never => {
    throw new ApiError(404, `Batch not found: ${id}`)
  }

  /** A run the run store has already dropped counts as failed, so old batches stay readable. */
  const lookup = (runId: string): Pick<Run, 'status' | 'result' | 'error'> => {
    try {
      return runs.get(runId)
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 404) return { status: 'failed', error: 'The run expired from the API memory' }
      throw error
    }
  }

  function view(batch: Stored): Batch {
    const items = batch.runIds.map((runId, i): BatchItem => {
      const run = lookup(runId)
      return {
        agent: batch.entries[i].agent,
        task: batch.entries[i].task,
        runId,
        status: run.status,
        ...(run.result !== undefined && { result: run.result }),
        ...(run.error !== undefined && { error: run.error }),
      }
    })
    return { id: batch.id, createdAt: batch.createdAt, status: batchStatus(items.map((i) => i.status)), items }
  }

  const isFinished = (batch: Stored): boolean => batch.runIds.every((id) => isTerminal(lookup(id).status))

  function remember(batch: Stored): void {
    const all = [...stored, batch]
    const overflow = all.length - maxBatches
    const droppable = all.filter((b) => b !== batch && isFinished(b)).slice(0, Math.max(0, overflow))
    stored = all.filter((b) => !droppable.includes(b))
  }

  function cancelRuns(ids: readonly string[]): void {
    for (const id of ids) {
      try {
        runs.cancel(id)
      } catch (error) {
        if (!(error instanceof ApiError)) throw error // already finished is fine
      }
    }
  }

  return {
    start(input) {
      const entries = parseItems(input)
      runs.preflight(entries)
      const ceiling = entries.reduce((sum, entry) => sum + runs.costCeilingUsd(entry.agent), 0)
      if (ceiling > maxCostUsd) {
        throw new ApiError(400, `This batch could cost up to ${ceiling} USD (the sum of its runs' budget caps); the limit is ${maxCostUsd} USD`)
      }
      const started: string[] = []
      try {
        for (const entry of entries) started.push(runs.start(entry.agent, entry.task).id)
      } catch (error) {
        cancelRuns(started)
        throw error
      }
      const batch: Stored = { id: newId(), createdAt: now(), entries, runIds: started }
      remember(batch)
      return view(batch)
    },

    get: (id) => view(find(id)),

    list: () => [...stored].reverse().map(view),

    cancel(id) {
      const batch = find(id)
      cancelRuns(batch.runIds)
      return view(batch)
    },

    async wait(id) {
      const batch = find(id)
      await Promise.all(batch.runIds.map((runId) => runs.wait(runId)))
      return view(batch)
    },

    subscribe(id, listener) {
      const batch = find(id)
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
        send('status', { batch: true, status: view(batch).status })
      }

      // A run the store already dropped cannot be followed; it counts as finished (see `lookup`).
      const unsubscribers: (() => void)[] = []
      batch.runIds.forEach((runId, i) => {
        try {
          unsubscribers.push(
            runs.subscribe(runId, (event) => {
              send(event.type, { ...event.data, runId, agent: batch.entries[i].agent })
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
    },
  }
}
