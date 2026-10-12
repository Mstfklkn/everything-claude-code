import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'

import { DEFAULT_OPTIONS } from '../../config/defaults.ts'
import type { LogFn } from '../../lib/logger.ts'
import type { AgentRegistry } from '../../registry/agents.ts'
import { ApiError } from '../../server/errors.ts'
import { MAX_GOAL_CHARS } from '../../teams/prompts.ts'
import type { TeamStore } from '../../teams/store.ts'
import type { Team, TeamRun } from '../../teams/types.ts'
import { redact } from '../services/redact.ts'
import type { Spawn } from '../services/process-manager.ts'

const TASK_TRIES = 2
const TEAM_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_LOG_LINES = 300
const STOP_GRACE_MS = 15_000
const MAX_PARTIAL_CHARS = 8192
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

export interface TeamActivity {
  readonly state: 'idle' | 'running' | 'exited'
  readonly kind?: 'plan' | 'run'
  readonly team?: string
  readonly runId?: string
  readonly startedAt?: number
  readonly exitedAt?: number
  readonly exitCode?: number | null
  /** A cancel was sent; asking again would interrupt the runner a second time, which kills it half-way. */
  readonly cancelRequested?: boolean
  /** The tail of the command's output, with key-like text hidden. */
  readonly lines: readonly string[]
}

export interface TeamsService {
  /** Planning and running are switched on (--allow-teams). Reading is always possible. */
  readonly writable: boolean
  /** The most a team run may spend in the worst case, in USD. */
  readonly maxCostUsd: number
  listTeams(): readonly Team[]
  getTeam(name: string): Team | undefined
  listRuns(): readonly TeamRun[]
  /** One run with anything key-like hidden, and its worst-case cost. */
  getRun(id: string): { readonly run: TeamRun; readonly worstCaseUsd: number } | undefined
  activity(): TeamActivity
  /** Starts `team plan`: the leader plans, nothing else runs. */
  plan(teamName: string, goal: unknown): TeamActivity
  /** Starts `team run`: the approval step of a planned run. */
  execute(id: string): TeamActivity
  /** Asks the running command to stop; the team runner then cancels its agent runs. */
  cancel(): TeamActivity
  shutdown(): void
}

export interface TeamsServiceOptions {
  readonly store: TeamStore
  readonly registry: AgentRegistry
  readonly repoRoot: string
  readonly env: Readonly<NodeJS.ProcessEnv>
  readonly writable: boolean
  readonly maxCostUsd: number
  readonly log: LogFn
  readonly spawn?: Spawn
  /** Sends a signal to a process; replaceable in tests. */
  readonly signal?: (pid: number, signal: NodeJS.Signals) => void
  readonly graceMs?: number
}

const ceilingUsd = (registry: AgentRegistry, agent: string): number => registry.get(agent)?.overrides.maxBudgetUsd ?? DEFAULT_OPTIONS.maxBudgetUsd

function hide(run: TeamRun): TeamRun {
  const text = (value: string | undefined): string | undefined => (value === undefined ? undefined : redact(value))
  return {
    ...run,
    goal: redact(run.goal),
    summary: text(run.summary),
    report: text(run.report),
    error: text(run.error),
    tasks: run.tasks.map((task) => ({ ...task, title: redact(task.title), instructions: redact(task.instructions), output: text(task.output), error: text(task.error) })),
  }
}

function sendSignal(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // already gone
  }
}

/**
 * Plans and runs teams by starting the `sdk:team` command as a child process: this panel never starts agents
 * itself, and the command keeps its own checks (plan validation, budget, one runner per run). Progress is read
 * from the stored runs. Only one command runs at a time.
 */
export function createTeamsService(options: TeamsServiceOptions): TeamsService {
  const { store, registry, repoRoot, writable, maxCostUsd, log } = options
  const spawn = options.spawn ?? nodeSpawn
  const signal = options.signal ?? sendSignal
  const graceMs = options.graceMs ?? STOP_GRACE_MS

  let activity: TeamActivity = { state: 'idle', lines: [] }
  let child: ChildProcess | undefined

  const worstCase = (run: TeamRun, team: Team): number =>
    ceilingUsd(registry, team.leader) + run.tasks.reduce((sum, task) => sum + ceilingUsd(registry, task.agent) * TASK_TRIES, 0)

  const addLines = (text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    activity = { ...activity, lines: [...activity.lines, ...fresh].slice(-MAX_LOG_LINES) }
  }

  function requireWritable(): void {
    if (!writable) throw new ApiError(404, 'Takım planlama ve çalıştırma kapalı. Paneli --allow-teams ile başlatın.')
    if (activity.state === 'running') throw new ApiError(409, 'Başka bir takım işlemi çalışıyor; bitmesini ya da iptal edilmesini bekleyin.')
  }

  function start(kind: 'plan' | 'run', team: string, args: readonly string[], runId?: string): TeamActivity {
    // One process, not the tsx wrapper: a signal then reaches the runner itself, and a forced stop really stops it.
    // Detached, so the terminal's Ctrl+C does not also interrupt it behind this service's back.
    const proc = spawn(process.execPath, ['--env-file-if-exists=.env', '--import', 'tsx', 'sdk/src/teams/main.ts', ...args], {
      cwd: repoRoot,
      env: options.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child = proc
    activity = { state: 'running', kind, team, runId, startedAt: Date.now(), lines: [] }
    for (const stream of [proc.stdout, proc.stderr]) {
      let partial = ''
      stream?.setEncoding('utf8')
      stream?.on('data', (chunk: string) => {
        const parts = (partial + chunk).split('\n')
        partial = parts.pop() ?? ''
        if (partial.length > MAX_PARTIAL_CHARS) {
          parts.push(partial)
          partial = ''
        }
        addLines(parts.join('\n'))
      })
      stream?.on('end', () => partial && addLines(partial))
    }
    const finish = (exitCode: number | null): void => {
      if (child !== proc) return
      child = undefined
      activity = { ...activity, state: 'exited', exitedAt: Date.now(), exitCode }
      log('info', 'team command exited', { kind, team, exitCode })
    }
    proc.once('error', (error) => {
      addLines(`[başlatılamadı] ${error.message}`)
      finish(null)
    })
    proc.once('exit', (code) => finish(code))
    log('info', 'team command started', { kind, team })
    return activity
  }

  return {
    writable,
    maxCostUsd,
    listTeams: () => store.listTeams(),
    getTeam: (name) => (TEAM_NAME.test(name) ? store.getTeam(name) : undefined),
    listRuns: () => store.listRuns().map(hide),
    getRun(id) {
      if (!RUN_ID.test(id)) return undefined
      const run = store.getRun(id)
      if (!run) return undefined
      const team = store.getTeam(run.team)
      return { run: hide(run), worstCaseUsd: team ? worstCase(run, team) : 0 }
    },
    activity: () => activity,

    plan(teamName, rawGoal) {
      requireWritable()
      const team = TEAM_NAME.test(teamName) ? store.getTeam(teamName) : undefined
      if (!team) throw new ApiError(404, 'Takım bulunamadı')
      const goal = typeof rawGoal === 'string' ? rawGoal.trim() : ''
      if (goal === '' || goal.length > MAX_GOAL_CHARS) throw new ApiError(400, `"goal" 1 ile ${MAX_GOAL_CHARS} karakter arasında olmalı`)
      // The command reads a leading dash as an option, so such a goal could not be passed as text.
      if (CONTROL.test(goal)) throw new ApiError(400, '"goal" denetim karakteri içeremez')
      if (goal.startsWith('-')) throw new ApiError(400, '"goal" tire ile başlayamaz')
      return start('plan', team.name, ['plan', team.name, goal])
    },

    execute(id) {
      requireWritable()
      const found = RUN_ID.test(id) ? store.getRun(id) : undefined
      if (!found) throw new ApiError(404, 'Takım koşusu bulunamadı')
      if (found.status !== 'planned') throw new ApiError(409, `Yalnızca planlanmış koşu çalıştırılabilir (bu koşu: ${found.status})`)
      const team = store.getTeam(found.team)
      if (!team) throw new ApiError(404, 'Takım bulunamadı')
      const worst = worstCase(found, team)
      if (worst > maxCostUsd) throw new ApiError(400, `Bütçeyi aşıyor: en kötü durum $${worst.toFixed(2)}, sınır $${maxCostUsd.toFixed(2)}`)
      return start('run', team.name, ['run', found.id], found.id)
    },

    cancel() {
      const proc = child
      if (!writable) throw new ApiError(404, 'Takım planlama ve çalıştırma kapalı. Paneli --allow-teams ile başlatın.')
      if (!proc || proc.pid === undefined || activity.state !== 'running') throw new ApiError(409, 'Çalışan bir takım işlemi yok')
      // The command treats the first interrupt as "cancel the run"; a second one would kill it half-way.
      if (activity.cancelRequested) return activity
      activity = { ...activity, cancelRequested: true }
      signal(proc.pid, 'SIGINT')
      const force = setTimeout(() => child === proc && proc.pid !== undefined && signal(proc.pid, 'SIGKILL'), graceMs)
      force.unref()
      proc.once('exit', () => clearTimeout(force))
      log('info', 'team command cancel requested', { team: activity.team })
      return activity
    },

    shutdown() {
      if (child?.pid !== undefined && activity.state === 'running' && !activity.cancelRequested) signal(child.pid, 'SIGINT')
    },
  }
}
