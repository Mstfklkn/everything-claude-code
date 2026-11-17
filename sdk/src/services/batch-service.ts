import { randomUUID } from 'node:crypto'

import { isTerminal, type Run, type RunEvent, type RunStatus } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import { followBatch } from './batch-events.ts'
import { boardAccess, createBoard, type Board, type BoardMessage } from './board.ts'
import { mergeTask, type BatchSummary } from './batch-merge.ts'
import { createLocks } from './file-locks.ts'
import { createWorkspace, type FileChange, type Workspace } from './workspace.ts'
import { MAX_TASK_LENGTH, type RunService } from './run-service.ts'

/** Most runs one batch may start. The queue and concurrency limits still apply to them. */
export const MAX_BATCH_ITEMS = 8
// Kept in step with the run store (200 runs): 25 batches of up to 8 runs.
const DEFAULT_MAX_BATCHES = 25
/** Most runs of a batch whose runs talk to each other (`talk`): every note they read and write costs turns. */
export const MAX_TALKING_ITEMS = 5
export const MAX_GOAL_CHARS = 2000
export const DEFAULT_MAX_BATCH_COST_USD = 8

export interface BatchItemInput {
  readonly agent: string
  readonly task: string
  /** A model of the catalog to use instead of the agent's own. */
  readonly model?: unknown
}

/** What a batch may add to its items. */
export interface BatchOptions {
  /** One goal for the whole batch; every item gets it in front of its own task. */
  readonly goal?: unknown
  /** Lets the runs leave notes for each other on a shared board. */
  readonly talk?: unknown
  /** Lets the runs change files of the repository (needs `talk`, and the server must allow it). */
  readonly write?: unknown
  /** The name of an agent that combines the answers into one report once every item is done. */
  readonly merge?: unknown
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
  /** Present when the runs share a notice board. */
  readonly talk?: true
  /** Present when the runs may change files. */
  readonly write?: true
  /** The merged report, when the batch was started with `merge`. */
  readonly summary?: BatchSummary
}

/** A run event tagged with its run and agent, or the final `{ batch: true, status }` event. */
export interface BatchEvent {
  readonly seq: number
  readonly type: RunEvent['type']
  readonly data: Readonly<Record<string, unknown>>
}

export interface BatchService {
  /** Starts every item as its own run. All or nothing: if one cannot start, the others are cancelled. */
  start(items: unknown, options?: BatchOptions): Batch
  get(id: string): Batch
  /** The file changes the runs of a writing batch made. Throws ApiError 404 when the batch does not write. */
  changes(id: string): readonly FileChange[]
  /** The notes the runs of a talking batch left for each other. Throws ApiError 404 when the batch has no board. */
  board(id: string): readonly BoardMessage[]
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
  /** The folder a batch started with `write` may change. Without it no batch may write. */
  readonly writeRoot?: string
  /** The folders below `writeRoot` a writing batch may change; without any, no batch may write. */
  readonly writeDirs?: readonly string[]
  readonly now?: () => number
  readonly newId?: () => string
}

/** How the merge run of a batch stands; replaced as it moves on. */
interface MergeState {
  readonly agent: string
  readonly runId?: string
  readonly skipped?: true
  readonly error?: string
}

interface Stored {
  readonly id: string
  readonly createdAt: number
  readonly entries: readonly BatchItemInput[]
  readonly runIds: readonly string[]
  readonly board?: Board
  readonly workspace?: Workspace
}

const bad = (message: string): never => {
  throw new ApiError(400, message)
}

function parseItems(input: unknown): BatchItemInput[] {
  if (!Array.isArray(input) || input.length === 0) return bad('"items" must be a non-empty list')
  if (input.length > MAX_BATCH_ITEMS) return bad(`A batch may have at most ${MAX_BATCH_ITEMS} items`)
  return input.map((item): BatchItemInput => {
    const { agent, task, model } = (typeof item === 'object' && item !== null ? item : {}) as { agent?: unknown; task?: unknown; model?: unknown }
    if (typeof agent !== 'string' || agent === '') return bad('Each item needs an "agent" name')
    if (typeof task !== 'string' || task.trim() === '') return bad('Each item needs a non-empty "task"')
    return { agent, task, ...(model !== undefined && { model }) }
  })
}

function parseOptions(options: BatchOptions = {}): { goal?: string; talk: boolean; write: boolean; merge?: string } {
  const { goal, talk, write, merge } = options
  if (merge !== undefined && (typeof merge !== 'string' || merge.trim() === '' || merge.length > 64)) return bad('"merge" must be the name of an agent')
  const mergeAgent = typeof merge === 'string' ? merge.trim() : undefined
  if (talk !== undefined && typeof talk !== 'boolean') return bad('"talk" must be a boolean')
  if (write !== undefined && typeof write !== 'boolean') return bad('"write" must be a boolean')
  if (goal === undefined) return { talk: talk === true, write: write === true, ...(mergeAgent && { merge: mergeAgent }) }
  if (typeof goal !== 'string' || goal.trim() === '') return bad('"goal" must be a non-empty string')
  if (goal.length > MAX_GOAL_CHARS) return bad(`"goal" must be at most ${MAX_GOAL_CHARS} characters`)
  return { goal: goal.trim(), talk: talk === true, write: write === true, ...(mergeAgent && { merge: mergeAgent }) }
}

const withGoal = (goal: string | undefined, task: string): string => (goal === undefined ? task : `Shared goal: ${goal}\n\nYour part: ${task}`)

/** The name each run posts under: the agent's name, with `#number` when the same agent appears twice (agent names never contain `#`). */
function boardNames(agents: readonly string[]): string[] {
  return agents.map((agent, i) => (agents.filter((other) => other === agent).length > 1 ? `${agent}#${i + 1}` : agent))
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
  const merges = new Map<string, MergeState>() // batch id -> how its merge run is doing
  const merging = new Map<string, Promise<void>>() // batch id -> resolves when its merge is over
  const cancelled = new Set<string>() // batches the user cancelled: they are not merged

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
    const summary = summaryOf(batch.id)
    return { id: batch.id, createdAt: batch.createdAt, status: batchStatus(items.map((i) => i.status)), items, ...(summary && { summary }), ...(batch.board && { talk: true as const }), ...(batch.workspace && { write: true as const }) }
  }

  const isFinished = (batch: Stored): boolean => batch.runIds.every((id) => isTerminal(lookup(id).status)) && !merging.has(batch.id)

  function remember(batch: Stored): void {
    const all = [...stored, batch]
    const overflow = all.length - maxBatches
    const droppable = all.filter((b) => b !== batch && isFinished(b)).slice(0, Math.max(0, overflow))
    stored = all.filter((b) => !droppable.includes(b))
  }

  function summaryOf(batchId: string): BatchSummary | undefined {
    const merge = merges.get(batchId)
    if (!merge) return undefined
    if (merge.runId) return { agent: merge.agent, runId: merge.runId, ...lookup(merge.runId) }
    if (merge.skipped) return { agent: merge.agent, status: 'skipped' }
    return merge.error ? { agent: merge.agent, status: 'failed', error: merge.error } : { agent: merge.agent, status: 'pending' }
  }

  /** Once every item is done, one more run combines the answers. Never throws: a merge that cannot run is recorded on the summary. */
  async function mergeWhenDone(batch: Stored, agent: string, goal: string | undefined): Promise<void> {
    await Promise.all(batch.runIds.map((runId) => runs.wait(runId).catch(() => undefined)))
    const finished = view(batch).items
    if (cancelled.has(batch.id) || !finished.some((item) => item.status === 'succeeded')) {
      merges.set(batch.id, { agent, skipped: true })
      return
    }
    try {
      const inputs = finished.map((item) => ({ agent: item.agent, status: item.status, text: (item.status === 'succeeded' ? item.result : item.error) ?? '' }))
      const run = runs.start(agent, mergeTask(goal, inputs))
      merges.set(batch.id, { agent, runId: run.id })
      await runs.wait(run.id).catch(() => undefined)
    } catch (error) {
      merges.set(batch.id, { agent, error: error instanceof ApiError ? error.message : 'The merge run could not start' })
    }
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
    start(input, options) {
      const { goal, talk, write, merge } = parseOptions(options)
      if (write && (!deps.writeRoot || (deps.writeDirs ?? []).length === 0)) throw new ApiError(403, 'Writing is turned off on this server (set AGENT_ALLOW_WRITE=1 and restart it)')
      if (write && !talk) return bad('"write" needs "talk": agents that change the same files must be able to tell each other')
      const items = parseItems(input)
      if (talk && items.length > MAX_TALKING_ITEMS) return bad(`A batch whose runs talk to each other may have at most ${MAX_TALKING_ITEMS} items`)
      if (goal !== undefined && items.some((item) => typeof item.task === 'string' && withGoal(goal, item.task).length > MAX_TASK_LENGTH)) {
        return bad(`The goal and an item's task together must be at most ${MAX_TASK_LENGTH} characters`)
      }
      const entries = items.map((item) => ({ ...item, task: typeof item.task === 'string' ? withGoal(goal, item.task) : item.task }))
      runs.preflight(entries)
      const ceiling = entries.reduce((sum, entry) => sum + runs.costCeilingUsd(entry.agent), merge === undefined ? 0 : runs.costCeilingUsd(merge))
      if (ceiling > maxCostUsd) {
        throw new ApiError(400, `This batch could cost up to ${ceiling} USD (the sum of its runs' budget caps); the limit is ${maxCostUsd} USD`)
      }
      const board = talk ? createBoard({ now }) : undefined
      const names = boardNames(entries.map((entry) => entry.agent))
      const workspace = write && board && deps.writeRoot
        ? createWorkspace({ root: deps.writeRoot, writeDirs: deps.writeDirs ?? [], locks: createLocks({ now }), now, onChange: (change) => void board.post(change.agent, `${change.kind === 'edit' ? 'edited' : 'wrote'} ${change.path}`) })
        : undefined
      const started: string[] = []
      try {
        entries.forEach((entry, i) => {
          started.push(runs.start(entry.agent, entry.task, { model: entry.model, ...(board && { board: boardAccess(board, names[i]) }), ...(workspace && { files: workspace.access(names[i]) }) }).id)
        })
      } catch (error) {
        cancelRuns(started)
        throw error
      }
      const batch: Stored = { id: newId(), createdAt: now(), entries, runIds: started, ...(board && { board }), ...(workspace && { workspace }) }
      remember(batch)
      if (merge !== undefined) {
        merges.set(batch.id, { agent: merge })
        const done = mergeWhenDone(batch, merge, goal).finally(() => merging.delete(batch.id))
        merging.set(batch.id, done)
      }
      return view(batch)
    },

    get: (id) => view(find(id)),

    changes(id) {
      const { workspace } = find(id)
      if (!workspace) throw new ApiError(404, `Batch ${id} does not write (start it with "write": true)`)
      return workspace.changes()
    },

    board(id) {
      const { board } = find(id)
      if (!board) throw new ApiError(404, `Batch ${id} has no board (start it with "talk": true)`)
      return board.read()
    },

    list: () => [...stored].reverse().map(view),

    cancel(id) {
      const batch = find(id)
      cancelled.add(id)
      cancelRuns([...batch.runIds, ...(merges.get(id)?.runId ? [merges.get(id)?.runId as string] : [])])
      return view(batch)
    },

    async wait(id) {
      const batch = find(id)
      await Promise.all(batch.runIds.map((runId) => runs.wait(runId)))
      await merging.get(id)
      return view(batch)
    },

    subscribe(id, listener) {
      const batch = find(id)
      return followBatch({ runs, agents: batch.entries.map((entry) => entry.agent), runIds: batch.runIds, status: () => view(batch).status, ...(batch.board && { board: batch.board }) }, listener)
    },
  }
}
