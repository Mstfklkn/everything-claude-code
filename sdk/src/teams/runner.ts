import { randomUUID } from 'node:crypto'

import { defaultLog, type LogFn } from '../lib/logger.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import type { Run } from '../repositories/run-repo.ts'
import { ApiError } from '../server/errors.ts'
import { parsePlan, planErrors } from './plan.ts'
import { createAgentRunner } from './agent-run.ts'
import { executeClaimed } from './execution.ts'
import { MAX_GOAL_CHARS, planningPrompt, repairPrompt } from './prompts.ts'
import type { TeamStore } from './store.ts'
import type { Team, TeamRun, TaskState } from './types.ts'

/** A problem with the request itself (unknown team, wrong state, over budget), not with an agent. */
export class TeamError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
    this.name = 'TeamError'
  }
}

/** What the team runner needs to run agents: the run service in this process, or the API (`remote-runs.ts`). */
export interface TeamRuns {
  /** Starts a run. Throws ApiError 429 when every slot is busy (the runner waits and tries again). */
  start(agent: string, task: string): Run | Promise<Run>
  /** Resolves once the run reaches a final state. */
  wait(id: string): Promise<Run>
  cancel(id: string): unknown
  /** The most one run of this agent can spend, in USD. Throws ApiError 404 for an unknown agent. */
  costCeilingUsd(agent: string): number
}

export interface TeamRunnerDeps {
  readonly runs: TeamRuns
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

  const agents = createAgentRunner({ runs, retryDelayMs, now })
  const { runAgent, failedAnswer } = agents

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
      return await executeClaimed({ agents, store, concurrency, maxAttempts, now, log }, found, team, signal)
    } finally {
      release()
    }
  }

  return { plan, execute }
}
