import { randomUUID } from 'node:crypto'

import { DEFAULT_OPTIONS, type AgentRunOptions } from '../config/defaults.ts'
import { defaultLog, type LogFn } from '../lib/logger.ts'
import type { AgentMessage } from '../lib/messages.ts'
import type { AgentRegistry, AgentSpec } from '../registry/agents.ts'
import type { Run, RunEvent, RunRepository, RunStatus } from '../repositories/run-repo.ts'
import { isTerminal } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import { createRunEventBus, type RunEventBus } from './run-events.ts'
import type { ModelCatalog } from '../config/model-catalog.ts'
import type { Collaboration } from './collaboration.ts'
import { createRunExecutor, type RunExecutor } from './run-executor.ts'

export interface AgentStreamInput {
  readonly prompt: string
  readonly overrides: Partial<AgentRunOptions>
  readonly signal: AbortSignal
  /** Set when the run may talk to the other runs of its batch, or change files. */
  readonly board?: Collaboration['board']
  readonly files?: Collaboration['files']
}

export type AgentStream = (input: AgentStreamInput) => AsyncIterable<AgentMessage>

export interface RunServiceDeps {
  readonly repo: RunRepository
  readonly registry: AgentRegistry
  readonly stream: AgentStream
  /** Run slots in use at once; an agent's `weight` says how many slots one of its runs takes. */
  readonly maxConcurrent?: number
  /** Runs allowed to wait for a slot. 0 (the default) rejects a run that cannot start at once. */
  readonly maxQueued?: number
  readonly timeoutMs?: number
  /** The models a run may ask for. Without it no run may name a model. */
  readonly models?: Pick<ModelCatalog, 'has'>
  readonly now?: () => number
  readonly newId?: () => string
  readonly log?: LogFn
}

export interface RunService {
  /** Starts a run for a registered agent, or queues it when all slots are busy. Throws ApiError (400/404/429). */
  start(agentName: string, task: string, options?: { readonly model?: unknown } & Collaboration): Run
  get(id: string): Run
  list(): readonly Run[]
  /** Checks that these runs could all be accepted right now (agents, tasks, queue room) without creating any. Throws ApiError (400/404/429). */
  preflight(items: readonly { readonly agent: string; readonly task: unknown; readonly model?: unknown }[]): void
  /** The most one run of this agent can spend, in USD (its budget cap). Throws ApiError 404 for an unknown agent. */
  costCeilingUsd(agentName: string): number
  /** Cancels an active run. Throws ApiError 409 if it already finished. */
  cancel(id: string): Run
  /** Resolves once the run reaches a terminal state (not when the agent process stops). */
  wait(id: string): Promise<Run>
  subscribe(id: string, listener: (event: RunEvent) => void): () => void
  /** Cancels every active run. Call before the process exits. */
  shutdown(): void
}

export const MAX_TASK_LENGTH = 10_000

function resolveSpec(registry: AgentRegistry, agentName: string): AgentSpec {
  const spec = registry.get(agentName)
  if (!spec) throw new ApiError(404, `Unknown agent: ${agentName}`)
  return spec
}

function validateTask(task: unknown): string {
  const trimmed = typeof task === 'string' ? task.trim() : ''
  if (trimmed === '') throw new ApiError(400, '"task" must be a non-empty string')
  if (trimmed.length > MAX_TASK_LENGTH) {
    throw new ApiError(400, `"task" must be at most ${MAX_TASK_LENGTH} characters`)
  }
  return trimmed
}

/** The model a run asked for, when the catalog knows it. Undefined when none was asked for. */
function validateModel(models: Pick<ModelCatalog, 'has'> | undefined, model: unknown): string | undefined {
  if (model === undefined) return undefined
  if (typeof model !== 'string' || !models?.has(model)) throw new ApiError(400, '"model" must be one of the models in the catalog (GET /models)')
  return model
}

interface Pending {
  readonly run: Run
  readonly spec: AgentSpec
  readonly weight: number
  readonly collab: Collaboration
}

function queuedRun(id: string, spec: AgentSpec, task: string, createdAt: number, model?: string): Run {
  return { id, agent: spec.name, task, ...(model && { model }), status: 'queued', createdAt }
}

function requireRun(repo: RunRepository, id: string): Run {
  const run = repo.get(id)
  if (!run) throw new ApiError(404, `Run not found: ${id}`)
  return run
}

function waitForTerminal(repo: RunRepository, bus: RunEventBus, id: string): Promise<Run> {
  requireRun(repo, id)
  return new Promise((resolve) => {
    let finished = false
    let unsubscribe = () => {}
    unsubscribe = bus.subscribe(id, (event) => {
      if (finished || event.type !== 'status' || !isTerminal(event.data.status as RunStatus)) return
      finished = true
      unsubscribe()
      resolve(requireRun(repo, id))
    })
    if (finished) unsubscribe()
  })
}

function cancelRun(repo: RunRepository, executor: RunExecutor, id: string): Run {
  const run = requireRun(repo, id)
  if (isTerminal(run.status)) throw new ApiError(409, `Run already ${run.status}`)

  try {
    return executor.transition(id, { status: 'cancelled' })
  } finally {
    executor.abort(id) // must happen even if a subscriber misbehaved
  }
}

/** Coordinates run lifecycle: validation, concurrency, queueing, execution, cancellation, events. */
export function createRunService(deps: RunServiceDeps): RunService {
  const { repo, registry } = deps
  const maxConcurrent = deps.maxConcurrent ?? 2
  const maxQueued = deps.maxQueued ?? 0
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  const log = deps.log ?? defaultLog

  const bus = createRunEventBus(repo, log)
  const executor = createRunExecutor({
    repo,
    bus,
    stream: deps.stream,
    timeoutMs: deps.timeoutMs ?? 300_000,
    now,
    log,
  })

  // Bookkeeping only: replaced or mutated here, never exposed. Run records stay immutable.
  let queue: readonly Pending[] = []
  const slots = new Map<string, number>() // run id -> weight, until its agent stream has stopped

  const slotsInUse = (): number => [...slots.values()].reduce((sum, weight) => sum + weight, 0)
  const weightOf = (spec: AgentSpec): number => Math.min(maxConcurrent, Math.max(1, Math.floor(spec.weight ?? 1)))
  const isWaiting = ({ run }: Pending): boolean => !isTerminal(requireRun(repo, run.id).status)

  const begin = ({ run, spec, weight, collab }: Pending): void => {
    slots.set(run.id, weight)
    executor
      .execute(run, spec, collab)
      .catch((error: unknown) => {
        log('error', 'run executor crashed', { runId: run.id, error: error instanceof Error ? error.message : String(error) })
      })
      .finally(() => {
        slots.delete(run.id)
        const final = repo.get(run.id)
        log('info', 'run finished', { runId: run.id, agent: spec.name, status: final?.status, durationMs: now() - run.createdAt })
        pump()
      })
  }

  /** Starts waiting runs in arrival order while they fit; a heavy run at the front is never overtaken. */
  const pump = (): void => {
    queue = queue.filter(isWaiting)
    while (queue.length > 0 && slotsInUse() + queue[0].weight <= maxConcurrent) {
      const [next, ...rest] = queue
      queue = rest
      begin(next)
    }
  }

  const cancel = (id: string): Run => {
    const wasStarted = slots.has(id)
    const cancelled = cancelRun(repo, executor, id)
    log('info', 'run cancel requested', { runId: id, started: wasStarted })
    if (!wasStarted) {
      queue = queue.filter((pending) => pending.run.id !== id)
      bus.clear(id) // the executor never ran it, so nobody else clears its listeners
    }
    return cancelled
  }

  return {
    start(agentName, task, options = {}) {
      const spec = resolveSpec(registry, agentName)
      const validTask = validateTask(task)
      const model = validateModel(deps.models, options.model)
      const weight = weightOf(spec)

      pump()
      const startsAtOnce = queue.length === 0 && slotsInUse() + weight <= maxConcurrent
      if (!startsAtOnce && queue.length >= maxQueued) {
        throw new ApiError(429, `Too many active runs (limit ${maxConcurrent}${maxQueued > 0 ? `, queue ${maxQueued}` : ''})`)
      }

      const run = repo.create(queuedRun(newId(), spec, validTask, now(), model))
      // The task text is not logged (it may hold secrets); only its length.
      log('info', 'run queued', { runId: run.id, agent: spec.name, taskChars: validTask.length, ...(model && { model }) })
      bus.emit(run.id, 'status', { status: 'queued' })
      queue = [...queue, { run, spec, weight, collab: { ...(options.board && { board: options.board }), ...(options.files && { files: options.files }) } }]
      pump()
      return run
    },

    preflight(items) {
      pump()
      let used = slotsInUse()
      let waiting = queue.length
      for (const { agent, task, model } of items) {
        const spec = resolveSpec(registry, agent)
        validateTask(task)
        validateModel(deps.models, model)
        const weight = weightOf(spec)
        if (waiting === 0 && used + weight <= maxConcurrent) used += weight
        else if (waiting >= maxQueued) throw new ApiError(429, `Too many active runs (limit ${maxConcurrent}${maxQueued > 0 ? `, queue ${maxQueued}` : ''})`)
        else waiting += 1
      }
    },

    costCeilingUsd: (agentName) => resolveSpec(registry, agentName).overrides.maxBudgetUsd ?? DEFAULT_OPTIONS.maxBudgetUsd,

    get: (id) => requireRun(repo, id),

    list: () => repo.list(),

    cancel,

    wait: (id) => waitForTerminal(repo, bus, id),

    subscribe(id, listener) {
      requireRun(repo, id)
      return bus.subscribe(id, listener)
    },

    shutdown() {
      repo.list().filter((run) => !isTerminal(run.status)).forEach((run) => cancel(run.id))
    },
  }
}
