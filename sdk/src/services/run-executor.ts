import type { LogFn } from '../lib/logger.ts'
import type { AgentSpec } from '../registry/agents.ts'
import { BOARD_PROMPT } from './board.ts'
import type { Collaboration } from './collaboration.ts'
import { FILES_PROMPT } from './workspace.ts'
import { isTerminal, type Run, type RunRepository } from '../repositories/run-repo.ts'
import type { RunEventBus } from './run-events.ts'
import type { AgentStream } from './run-service.ts'

export interface RunExecutorDeps {
  readonly repo: RunRepository
  readonly bus: RunEventBus
  readonly stream: AgentStream
  readonly timeoutMs: number
  readonly now: () => number
  readonly log: LogFn
}

/** Message events kept per run; later ones are dropped (the result is still recorded). */
export const MAX_MESSAGES_PER_RUN = 500
/** Longest result or error text stored for a run. */
export const MAX_RESULT_CHARS = 100_000
/** Streamed and stored message text is shortened; the final result keeps the larger limit. */
export const MAX_EVENT_TEXT_CHARS = 20_000

export type Transition = (
  id: string,
  patch: Partial<Omit<Run, 'id'>> & Pick<Run, 'status'>,
) => Run

export interface RunExecutor {
  /** Drives one run to a terminal state. Resolves with its final record. */
  execute(run: Run, spec: AgentSpec, collab?: Collaboration): Promise<Run>
  /** Moves a run to a new status; transitions after a terminal state are ignored. */
  transition: Transition
  abort(id: string): void
  /** Runs whose agent stream has not stopped yet (a cancelled run counts until it does). */
  activeCount(): number
}

function getRun(repo: RunRepository, id: string): Run {
  const run = repo.get(id)
  if (!run) throw new Error(`Run not found: ${id}`)
  return run
}

function createTransition(deps: RunExecutorDeps): Transition {
  const { repo, bus, now } = deps
  return (id, patch) => {
    const run = getRun(repo, id)
    if (isTerminal(run.status)) return run

    const finishedAt = isTerminal(patch.status) ? now() : undefined
    const updated = repo.update(id, { ...patch, ...(finishedAt !== undefined && { finishedAt }) })
    bus.emit(id, 'status', { status: updated.status, ...(updated.error !== undefined && { error: updated.error }) })
    return updated
  }
}

/** Pumps the agent stream into events. Returns true when it produced a result. */
async function consume(
  deps: RunExecutorDeps,
  transition: Transition,
  run: Run,
  spec: AgentSpec,
  signal: AbortSignal,
  collab: Collaboration = {},
): Promise<boolean> {
  const { board, files } = collab
  const { repo, bus, stream } = deps
  const messages = stream({ prompt: spec.buildPrompt(run.task) + (board ? BOARD_PROMPT : '') + (files ? FILES_PROMPT : ''), ...(board && { board }), ...(files && { files }), overrides: run.model ? { ...spec.overrides, model: run.model, subagentModel: run.model } : spec.overrides, signal })
  let emitted = 0

  for await (const message of messages) {
    if (message.kind === 'result') {
      const text = message.text.slice(0, MAX_RESULT_CHARS)
      transition(
        run.id,
        message.ok ? { status: 'succeeded', result: text } : { status: 'failed', error: text },
      )
      return true
    }
    if (emitted < MAX_MESSAGES_PER_RUN && !isTerminal(getRun(repo, run.id).status)) {
      bus.emit(run.id, 'message', message.kind === 'text' ? { ...message, text: message.text.slice(0, MAX_EVENT_TEXT_CHARS) } : message)
      emitted += 1
    }
  }
  return false
}

export function createRunExecutor(deps: RunExecutorDeps): RunExecutor {
  const { repo, bus, now, log } = deps
  // Bookkeeping only: this map is intentionally mutable. Run records are immutable.
  const controllers = new Map<string, AbortController>()
  const transition = createTransition(deps)

  const execute: RunExecutor['execute'] = async (run, spec, collab) => {
    const timeoutMs = spec.timeoutMs ?? deps.timeoutMs
    const controller = new AbortController()
    controllers.set(run.id, controller)
    // The run ends at the deadline even if the stream ignores abort; the slot is
    // released only when the stream actually stops.
    const timer = setTimeout(() => {
      transition(run.id, { status: 'failed', error: `Run timed out after ${timeoutMs}ms` })
      controller.abort()
    }, timeoutMs)
    // Clients get a generic message; details go to the server log.
    const fail = (error?: unknown) => {
      if (isTerminal(getRun(repo, run.id).status)) return
      if (error !== undefined) {
        log('error', 'agent run failed', {
          runId: run.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      transition(run.id, {
        status: 'failed',
        error: error === undefined ? 'Agent finished without a result' : 'Agent run failed',
      })
    }

    try {
      transition(run.id, { status: 'running', startedAt: now() })
      if (!(await consume(deps, transition, run, spec, controller.signal, collab))) fail()
    } catch (error) {
      fail(error)
    } finally {
      clearTimeout(timer)
      controllers.delete(run.id)
      bus.clear(run.id)
    }
    return getRun(repo, run.id)
  }

  return {
    execute,
    transition,
    abort: (id) => controllers.get(id)?.abort(),
    activeCount: () => controllers.size,
  }
}
