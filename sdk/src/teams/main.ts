import path from 'node:path'

import { createLogger, loggerOptionsFromEnv } from '../lib/logger.ts'
import { readProjectSettings } from '../config/project-settings.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { createClient, isLoopbackUrl } from '../client/client.ts'
import { readLimits } from '../server/config.ts'
import { runTeamCli } from './cli.ts'
import { costCeilingFor, createRemoteRuns } from './remote-runs.ts'
import { createTeamRunner, TeamError, type TeamRuns } from './runner.ts'
import { createTeamStore } from './store.ts'

// A bad setting should be one clear line, not a stack trace.
process.on('uncaughtException', (error) => {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
})

function positiveNumber(raw: string | undefined, fallback: number, key: string): number {
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${key}: ${raw} (use a positive number)`)
  return value
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

// File only: stderr is part of the command's output.
const log = createLogger({ ...loggerOptionsFromEnv('team', REPO_ROOT, process.env), stderr: false })
const limits = readLimits(process.env)
const settings = readProjectSettings(path.join(REPO_ROOT, 'project-settings.json'))
const registry = createDiskRegistry({ agentsDir: path.join(REPO_ROOT, 'agents'), settings })
// The agents run on the API process (one place for the limits and the history of runs). `list`, `show` and `create` need
// no API, so the client is made on first use and the error says what to start.
const apiUrl = process.env.AGENT_API_URL || 'http://127.0.0.1:8787'
const remote = (): TeamRuns => {
  const token = process.env.AGENT_API_TOKEN
  if (!token) throw new TeamError(503, 'Team runs go through the agent API: set AGENT_API_TOKEN (see .env.example) and start it with npm run sdk:serve.')
  if (!isLoopbackUrl(apiUrl)) throw new TeamError(400, `Refusing to send the API token to a non-local server: ${apiUrl}`)
  return createRemoteRuns({ client: createClient({ baseUrl: apiUrl, token }), registry })
}
let connected: TeamRuns | undefined
const runs: TeamRuns = {
  start: async (agent, task) => (connected ??= remote()).start(agent, task),
  wait: async (id) => (connected ??= remote()).wait(id),
  cancel: async (id) => (connected ??= remote()).cancel(id),
  costCeilingUsd: (agent) => costCeilingFor(registry, agent),
}
const store = createTeamStore({ teamsDir: path.join(REPO_ROOT, 'teams'), runsDir: path.join(REPO_ROOT, '.team-runs') })
const runner = createTeamRunner({
  runs,
  registry,
  store,
  concurrency: limits.maxConcurrent,
  log,
  maxCostUsd: positiveNumber(process.env.TEAM_MAX_COST_USD, 10, 'TEAM_MAX_COST_USD'),
})

// First Ctrl+C cancels the team run (and its agent runs); a second one kills the process.
const interrupt = new AbortController()
process.once('SIGINT', () => interrupt.abort())

log('info', 'team command', { command: process.argv[2] ?? '' })
runTeamCli(process.argv.slice(2), {
  store,
  registry,
  runner,
  signal: interrupt.signal,
  io: { stdout: (text) => void process.stdout.write(text), stderr: (text) => void process.stderr.write(text) },
}).then((code) => process.exit(code))
