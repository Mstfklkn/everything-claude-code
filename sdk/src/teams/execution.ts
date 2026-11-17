import type { LogFn } from '../lib/logger.ts'
import { ApiError } from '../server/errors.ts'
import type { AgentRunner } from './agent-run.ts'
import { reportPrompt, taskPrompt } from './prompts.ts'
import { applyPatch, readyTasks, skipBlocked } from './schedule.ts'
import type { TeamStore } from './store.ts'
import type { Team, TeamRun, TaskState } from './types.ts'

const MAX_OUTPUT_CHARS = 20_000

export interface ExecutionDeps {
  readonly agents: AgentRunner
  readonly store: TeamStore
  /** Tasks running at once. */
  readonly concurrency: number
  /** Tries per task. */
  readonly maxAttempts: number
  readonly now: () => number
  readonly log: LogFn
}

/**
 * Runs the tasks of a planned run: the ready ones (up to `concurrency` at once), each with its retries, then the leader's
 * report. Every change of the run is saved. One internal signal follows the caller's and also fires if this fails, so no
 * agent run is left behind; a cancelled run records what was skipped.
 */
export async function executeClaimed(deps: ExecutionDeps, found: TeamRun, team: Team, outer?: AbortSignal): Promise<TeamRun> {
  const { agents, store, concurrency, maxAttempts, now, log } = deps
  const saved = (run: TeamRun): TeamRun => {
    store.saveRun(run)
    return run
  }
  const stop = new AbortController()
  const signal = stop.signal
  if (outer?.aborted) stop.abort()
  outer?.addEventListener('abort', () => stop.abort(), { once: true })

  let state: TeamRun = saved({ ...found, status: 'running', updatedAt: now() })
  const update = (patch: Partial<TeamRun>): void => {
    state = saved({ ...state, ...patch, updatedAt: now() })
  }
  const patchTask = (taskId: string, patch: Partial<Omit<TaskState, 'id'>>): void => update({ tasks: applyPatch(state.tasks, taskId, patch) })

  const runTask = async (task: TaskState): Promise<void> => {
    const done = state.tasks.filter((candidate) => candidate.status === 'done')
    const prompt = taskPrompt(state.goal, task, done)
    for (let attempt = task.attempts + 1; attempt <= maxAttempts; attempt += 1) {
      patchTask(task.id, { status: 'running', attempts: attempt })
      try {
        const run = await agents.runAgent(task.agent, prompt, signal, (runId) => patchTask(task.id, { runId }))
        if (run.status === 'succeeded') return patchTask(task.id, { status: 'done', output: (run.result ?? '').slice(0, MAX_OUTPUT_CHARS), error: undefined })
        patchTask(task.id, { status: 'failed', error: run.error ?? run.status })
      } catch (error) {
        patchTask(task.id, { status: 'failed', error: error instanceof Error ? error.message : String(error) })
        // A rejected request (400, 404) fails the same way every time; only a busy service is worth another try.
        if (error instanceof ApiError && error.statusCode !== 429) return
      }
      if (signal.aborted) return
    }
  }

  const inflight = new Map<string, Promise<void>>()
  try {
    while (!signal.aborted) {
      update({ tasks: skipBlocked(state.tasks) })
      for (const task of readyTasks(state.tasks).slice(0, concurrency - inflight.size)) {
        patchTask(task.id, { status: 'running' })
        inflight.set(task.id, runTask(task).finally(() => inflight.delete(task.id)))
      }
      if (inflight.size === 0) break
      await Promise.race(inflight.values())
    }
    await Promise.allSettled(inflight.values())

    if (signal.aborted) {
      const settled = state.tasks.map((task): TaskState =>
        task.status === 'pending' || task.status === 'running' ? { ...task, status: 'skipped', error: 'cancelled' } : task,
      )
      update({ status: 'cancelled', tasks: settled })
      return state
    }

    const allDone = state.tasks.every((task) => task.status === 'done')
    const report = await agents.runAgent(team.leader, reportPrompt(team, state.goal, { summary: state.summary ?? '' }, state.tasks), signal).catch((error: unknown) => agents.failedAnswer(error))
    if (report.status !== 'succeeded') log('warn', 'team report failed', { runId: state.id, status: report.status })
    update({
      status: signal.aborted ? 'cancelled' : allDone ? 'done' : 'failed',
      report: report.status === 'succeeded' ? (report.result ?? '').slice(0, MAX_OUTPUT_CHARS) : undefined,
      error: allDone ? undefined : 'some tasks did not finish',
    })
    return state
  } catch (error) {
    stop.abort() // cancel what is still running, then record why the run ended
    await Promise.allSettled(inflight.values())
    update({ status: 'failed', error: error instanceof Error ? error.message : String(error) })
    throw error
  }
}
