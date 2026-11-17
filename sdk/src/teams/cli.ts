import type { AgentRegistry } from '../registry/agents.ts'
import { clean } from '../client/format.ts'
import { TeamError, type TeamRunner } from './runner.ts'
import type { TeamStore } from './store.ts'
import type { TeamRun } from './types.ts'

export interface TeamCliIo {
  stdout(text: string): void
  stderr(text: string): void
}

export interface TeamCliDeps {
  readonly store: TeamStore
  readonly registry: AgentRegistry
  readonly runner: TeamRunner
  readonly io: TeamCliIo
  readonly signal?: AbortSignal
}

const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2

export const TEAM_USAGE = `Usage:
  team list                                   Teams
  team show <team>                            One team
  team create <name> --leader <agent> --members a,b --description "..." [--force]
  team plan <team> "<goal>"                   The leader plans; nothing else runs yet
  team run <run-id>                           Runs a planned run (this is the approval step)
  team status [run-id]                        One run, or all runs`

class UsageError extends Error {}

interface Parsed {
  readonly positionals: readonly string[]
  readonly flags: Readonly<Record<string, string | true>>
}

const VALUE_FLAGS = ['leader', 'members', 'description']

function parse(args: readonly string[]): Parsed {
  const positionals: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const name = arg.slice(2)
    if (name === 'force') flags[name] = true
    else if (VALUE_FLAGS.includes(name) && i + 1 < args.length) flags[name] = args[++i]
    else throw new UsageError(`Unknown or incomplete option: ${arg}`)
  }
  return { positionals, flags }
}

const need = (value: string | undefined, label: string): string => {
  if (value === undefined || value === '') throw new UsageError(`Missing ${label}`)
  return value
}

const flag = (parsed: Parsed, name: string): string => {
  const value = parsed.flags[name]
  return need(typeof value === 'string' ? value : undefined, `--${name}`)
}

function formatRun(run: TeamRun): string {
  const tasks = run.tasks.map((task) => {
    const deps = task.dependsOn.length > 0 ? ` after ${task.dependsOn.join(', ')}` : ''
    return `  [${task.status.padEnd(7)}] ${task.id} (${task.agent})${deps} — ${task.title}${task.error ? ` — ${task.error}` : ''}`
  })
  return clean([`${run.id}  ${run.status}  team ${run.team}`, `goal: ${run.goal}`, ...(run.summary ? [`plan: ${run.summary}`] : []), ...tasks, ...(run.error ? [`error: ${run.error}`] : [])].join('\n'))
}

function create(parsed: Parsed, { store, registry, io }: TeamCliDeps): number {
  const name = need(parsed.positionals[1], 'team name')
  const leader = flag(parsed, 'leader')
  const members = flag(parsed, 'members').split(',').map((member) => member.trim()).filter(Boolean)
  const unknown = [leader, ...members].filter((agent) => !registry.get(agent))
  if (unknown.length > 0) {
    io.stderr(`Unknown agents: ${unknown.join(', ')}\n`)
    return EXIT_FAILED
  }
  store.saveTeam({ name, description: flag(parsed, 'description'), leader, members }, { force: parsed.flags.force === true })
  io.stdout(`saved team ${name}\n`)
  return EXIT_OK
}

async function dispatch(parsed: Parsed, deps: TeamCliDeps): Promise<number> {
  const { store, runner, io, signal } = deps
  const [command] = parsed.positionals
  switch (command) {
    case 'list': {
      const teams = store.listTeams()
      io.stdout(teams.length === 0 ? 'no teams\n' : `${teams.map((team) => `${team.name}  leader ${team.leader}  members ${team.members.join(', ')}\n    ${team.description}`).join('\n')}\n`)
      return EXIT_OK
    }
    case 'show': {
      const name = need(parsed.positionals[1], 'team name')
      const team = store.getTeam(name)
      if (!team) {
        io.stderr(`Unknown team: ${name}\n`)
        return EXIT_FAILED
      }
      io.stdout(`${JSON.stringify(team, null, 2)}\n`)
      return EXIT_OK
    }
    case 'create':
      return create(parsed, deps)
    case 'plan': {
      const run = await runner.plan(need(parsed.positionals[1], 'team name'), need(parsed.positionals[2], 'goal'), signal)
      io.stdout(`${formatRun(run)}\n`)
      if (run.status !== 'planned') return EXIT_FAILED
      io.stdout(`\nLooks right? Run it with: npm run sdk:team -- run ${run.id}\n`)
      return EXIT_OK
    }
    case 'run': {
      const run = await runner.execute(need(parsed.positionals[1], 'run id'), signal)
      io.stdout(`${formatRun(run)}\n`)
      if (run.report) io.stdout(`\n--- report ---\n${clean(run.report)}\n`)
      return run.status === 'done' ? EXIT_OK : EXIT_FAILED
    }
    case 'status': {
      const id = parsed.positionals[1]
      if (id === undefined) {
        const runs = store.listRuns()
        io.stdout(runs.length === 0 ? 'no runs\n' : `${runs.map((run) => `${run.id}  ${run.status.padEnd(9)} ${run.team}  ${run.goal.slice(0, 60)}`).join('\n')}\n`)
        return EXIT_OK
      }
      const run = store.getRun(id)
      if (!run) {
        io.stderr(`Run not found: ${id}\n`)
        return EXIT_FAILED
      }
      io.stdout(`${formatRun(run)}\n`)
      return EXIT_OK
    }
    default:
      throw new UsageError(command === undefined ? 'Missing command' : `Unknown command: ${command}`)
  }
}

/** Runs one `team` command and returns the exit code (0 ok, 1 failed, 2 usage). */
export async function runTeamCli(args: readonly string[], deps: TeamCliDeps): Promise<number> {
  try {
    return await dispatch(parse(args), deps)
  } catch (error) {
    if (error instanceof UsageError) {
      deps.io.stderr(`${error.message}\n\n${TEAM_USAGE}\n`)
      return EXIT_USAGE
    }
    deps.io.stderr(`${error instanceof TeamError || error instanceof Error ? error.message : String(error)}\n`)
    return EXIT_FAILED
  }
}
