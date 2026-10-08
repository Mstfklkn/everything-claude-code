import { randomUUID } from 'node:crypto'

import { defaultLog, type LogFn } from '../lib/logger.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import type { Run } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import type { RunService } from '../services/run-service.ts'
import { parsePlan, planErrors } from './plan.ts'
import { MAX_GOAL_CHARS, planningPrompt, repairPrompt, reportPrompt, taskPrompt } from './prompts.ts'
import { applyPatch, isFinished, readyTasks, skipBlocked } from './schedule.ts'
import type { TeamStore } from './store.ts'
import type { Team, TeamRun, TaskState } from './types.ts'

/** A problem with the request itself (unknown team, wrong state, over budget), not with an agent. */
export class TeamError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'TeamError'
  }
}

export interface TeamRunnerDeps {
  readonly runs: RunService
  readonly registry: AgentRegistry
  readonly store: TeamStore
  /** Tasks running at once (default 2). The run service's own slot limit still applies. */
  readonly concurrency?: number
  /** Most a team run may spend in the worst case, in USD (default 10). Checked before anything runs. */
  readonly maxCostUsd?: number
  /** Tries per task (default 2). */
  readonly maxAttempts?: number
  /** Wait between tries to start a run while all slots are busy. */
  readonly retryDelayMs?: number
  readonly now?: () => number
  readonly newId?: () => string
  readonly log?: LogFn
}

export interface TeamRunner {
  /** Asks the team's leader for a plan and stores it. A plan that stays invalid gives a `failed` run. */
  plan(teamName: string, goal: string, signal?: AbortSignal): Promise<TeamRun>
  /** Runs a `planned` run to the end. Aborting the signal cancels it. */
  execute(id: string, signal?: AbortSignal): Promise<TeamRun>
}

const MAX_OUTPUT_CHARS = 20_000
const MAX_START_TRIES = 600

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function validateGoal(goal: unknown): string {
  const trimmed = typeof goal === 'string' ? goal.trim() : ''
  if (trimmed === '') throw new TeamError(400, '"goal" must be a non-empty string')
  if (trimmed.length > MAX_GOAL_CHARS) throw new TeamError(400, `"goal" must be at most ${MAX_GOAL_CHARS} characters`)
  return trimmed
}

/** A NaN or non-positive limit would silently switch a safeguard off, so it is refused. */
function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} must be a positive number`)
  return value
}

export function createTeamRunner(deps: TeamRunnerDeps): TeamRunner {
  const { runs, registry, store } = deps
  const concurrency = positive(deps.concurrency ?? 2, 'concurrency')
  const maxCostUsd = positive(deps.maxCostUsd ?? 10, 'maxCostUsd')
  const maxAttempts = positive(deps.maxAttempts ?? 2, 'maxAttempts')
  const retryDelayMs = deps.retryDelayMs ?? 500
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? randomUUID
  const log = deps.log ?? defaultLog

  const requireTeam = (name: string): Team => {
    const team = store.getTeam(name)
    if (!team) throw new TeamError(404, `Unknown team: ${name}`)
    const missing = [team.leader, ...team.members].filter((agent) => !registry.get(agent))
    if (missing.length > 0) throw new TeamError(400, `Team "${name}" uses agents that do not exist: ${missing.join(', ')}`)
    return team
  }

  /** Starts a run, waiting while the service has no free slot. */
  const startRun = async (agent: string, prompt: string, signal?: AbortSignal): Promise<Run> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return runs.start(agent, prompt)
      } catch (error) {
        const busy = error instanceof ApiError && error.statusCode === 429
        if (!busy || attempt >= MAX_START_TRIES || signal?.aborted) throw error
        await sleep(retryDelayMs)
      }
    }
  }

  /** One agent run to the end; the run is cancelled if the signal aborts. Never throws for a failed run. */
  const runAgent = async (agent: string, prompt: string, signal?: AbortSignal, onStart?: (id: string) => void): Promise<Run> => {
    const started = await startRun(agent, prompt, signal)
    onStart?.(started.id)
    const cancel = () => {
      try {
        runs.cancel(started.id)
      } catch {
        // already finished
      }
    }
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    try {
      return await runs.wait(started.id)
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  const failedAnswer = (error: unknown): Run => ({
    id: '',
    agent: '',
    task: '',
    status: 'failed',
    error: error instanceof Error ? error.message : String(error),
    createdAt: now(),
  })

  const failedPlan = (run: TeamRun, error: string): TeamRun => ({ ...run, status: 'failed', error, updatedAt: now() })

  const plan = async (teamName: string, rawGoal: string, signal?: AbortSignal): Promise<TeamRun> => {
    const team = requireTeam(teamName)
    const goal = validateGoal(rawGoal)
    if (2 * runs.costCeilingUsd(team.leader) > maxCostUsd) {
      throw new TeamError(400, `Over the budget: planning (with one repair try) could cost $${(2 * runs.costCeilingUsd(team.leader)).toFixed(2)}, limit $${maxCostUsd.toFixed(2)}`)
    }
    const base: TeamRun = { id: newId(), team: team.name, goal, status: 'planning', createdAt: now(), updatedAt: now(), tasks: [] }
    store.saveRun(base)

    let prompt = planningPrompt(team, goal, registry)
    let errors: readonly string[] = []
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const answer = await runAgent(team.leader, prompt, signal).catch((error: unknown) => failedAnswer(error))
      if (signal?.aborted) return saved({ ...base, status: 'cancelled', updatedAt: now() })
      if (answer.status !== 'succeeded') return saved(failedPlan(base, `the leader's run ${answer.status}: ${answer.error ?? ''}`.trim()))
      const parsed = parsePlan(answer.result ?? '', team)
      if (parsed.ok) {
        const tasks = parsed.plan.tasks.map((task): TaskState => ({ ...task, status: 'pending', attempts: 0 }))
        return saved({ ...base, status: 'planned', summary: parsed.plan.summary, tasks, updatedAt: now() })
      }
      errors = parsed.errors
      prompt = repairPrompt(team, goal, registry, errors)
    }
    return saved(failedPlan(base, `the plan was invalid: ${errors.join('; ')}`))
  }

  const saved = (run: TeamRun): TeamRun => {
    store.saveRun(run)
    return run
  }

  const worstCaseUsd = (team: Team, run: TeamRun): number =>
    runs.costCeilingUsd(team.leader) + run.tasks.reduce((sum, task) => sum + runs.costCeilingUsd(task.agent) * maxAttempts, 0)

  /** Checks a stored run before anything is spent: it is planned, its plan still fits the team, and it fits the budget. */
  const checkExecutable = (run: TeamRun | undefined, id: string): { readonly run: TeamRun; readonly team: Team } => {
    if (!run) throw new TeamError(404, `Team run not found: ${id}`)
    if (run.status !== 'planned') throw new TeamError(409, `Only a planned run can be executed (this one is ${run.status})`)
    const team = requireTeam(run.team)
    const errors = planErrors({ summary: run.summary ?? '', tasks: run.tasks }, team)
    if (errors.length > 0) throw new TeamError(400, `The saved plan no longer fits the team: ${errors.join('; ')}`)
    const worst = worstCaseUsd(team, run)
    if (worst > maxCostUsd) throw new TeamError(400, `Over the budget: worst case $${worst.toFixed(2)}, limit $${maxCostUsd.toFixed(2)}`)
    return { run, team }
  }

  const execute = async (id: string, signal?: AbortSignal): Promise<TeamRun> => {
    checkExecutable(store.getRun(id), id) // fail early, and with the right status code, before taking the lock
    let release: () => void
    try {
      release = store.claimRun(id)
    } catch (error) {
      throw new TeamError(409, error instanceof Error ? error.message : String(error))
    }
    try {
      const { run: found, team } = checkExecutable(store.getRun(id), id) // again: it may have changed while we waited
      return await executeClaimed(found, team, signal)
    } finally {
      release()
    }
  }

  const executeClaimed = async (found: TeamRun, team: Team, outer?: AbortSignal): Promise<TeamRun> => {
    // One internal signal: it follows the caller's, and also fires if this function fails, so no agent run is left behind.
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
          const run = await runAgent(task.agent, prompt, signal, (runId) => patchTask(task.id, { runId }))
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
      const report = await runAgent(team.leader, reportPrompt(team, state.goal, { summary: state.summary ?? '' }, state.tasks), signal).catch((error: unknown) => failedAnswer(error))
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

  return { plan, execute }
}
