import { randomUUID } from 'node:crypto'

import type { AgentRunOptions } from '../config/defaults.ts'
import { defaultLog, type LogFn } from '../lib/logger.ts'
import type { AgentMessage } from '../lib/messages.ts'
import type { AgentRegistry, AgentSpec } from '../registry/agents.ts'
import type { Run, RunEvent, RunRepository, RunStatus } from '../repositories/run-repo.ts'
import { isTerminal } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import { createRunEventBus, type RunEventBus } from './run-events.ts'
import { createRunExecutor, type RunExecutor } from './run-executor.ts'

export interface AgentStreamInput {
  readonly prompt: string
  readonly overrides: Partial<AgentRunOptions>
  readonly signal: AbortSignal
}

export type AgentStream = (input: AgentStreamInput) => AsyncIterable<AgentMessage>

export interface RunServiceDeps {
  readonly repo: RunRepository
  readonly registry: AgentRegistry
  readonly stream: AgentStream
  readonly maxConcurrent?: number
  readonly timeoutMs?: number
  readonly now?: () => number
  readonly newId?: () => string
  readonly log?: LogFn
}

export interface RunService {
  /** Queues a run for a registered agent. Throws ApiError (400/404/429). */
  start(agentName: string, task: string): Run
  get(id: string): Run
  list(): readonly Run[]
  /** Cancels an active run. Throws ApiError 409 if it already finished. */
  cancel(id: string): Run
  /** Resolves once the run reaches a terminal state (not when the agent process stops). */
  wait(id: string): Promise<Run>
  subscribe(id: string, listener: (event: RunEvent) => void): () => void
  /** Cancels every active run. Call before the process exits. */
  shutdown(): void
}

const MAX_TASK_LENGTH = 10_000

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

function assertCapacity(active: number, limit: number): void {
  if (active >= limit) throw new ApiError(429, `Too many active runs (limit ${limit})`)
}

function queuedRun(id: string, spec: AgentSpec, task: string, createdAt: number): Run {
  return { id, agent: spec.name, task, status: 'queued', createdAt }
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

/** Starts a run in the background; an executor crash is logged instead of becoming an unhandled rejection. */
function launch(executor: RunExecutor, run: Run, spec: AgentSpec, log: LogFn): void {
  executor.execute(run, spec).catch((error: unknown) => {
    log('error', 'run executor crashed', {
      runId: run.id,
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

/** Coordinates run lifecycle: validation, concurrency, execution, cancellation, events. */
export function createRunService(deps: RunServiceDeps): RunService {
  const { repo, registry } = deps
  const maxConcurrent = deps.maxConcurrent ?? 2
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

  return {
    start(agentName, task) {
      const spec = resolveSpec(registry, agentName)
      const validTask = validateTask(task)
      assertCapacity(executor.activeCount(), maxConcurrent)

      const run = repo.create(queuedRun(newId(), spec, validTask, now()))
      bus.emit(run.id, 'status', { status: 'queued' })
      launch(executor, run, spec, log)
      return run
    },

    get: (id) => requireRun(repo, id),

    list: () => repo.list(),

    cancel: (id) => cancelRun(repo, executor, id),

    wait: (id) => waitForTerminal(repo, bus, id),

    subscribe(id, listener) {
      requireRun(repo, id)
      return bus.subscribe(id, listener)
    },

    shutdown() {
      const active = repo.list().filter((run) => !isTerminal(run.status))
      active.forEach((run) => cancelRun(repo, executor, run.id))
    },
  }
}
