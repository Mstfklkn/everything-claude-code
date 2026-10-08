import path from 'node:path'

import { readProjectSettings } from '../config/project-settings.ts'
import { streamAgent } from '../lib/run-agent.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { createInMemoryRunRepository } from '../repositories/run-repo.ts'
import { readLimits } from '../server/config.ts'
import { createRunService } from '../services/run-service.ts'
import { runTeamCli } from './cli.ts'
import { createTeamRunner } from './runner.ts'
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

const limits = readLimits(process.env)
const settings = readProjectSettings(path.join(REPO_ROOT, 'project-settings.json'))
const registry = createDiskRegistry({ agentsDir: path.join(REPO_ROOT, 'agents'), settings })
const runs = createRunService({
  repo: createInMemoryRunRepository(),
  registry,
  stream: streamAgent,
  timeoutMs: settings.runs.timeoutSeconds * 1000,
  maxConcurrent: limits.maxConcurrent,
  maxQueued: 50,
})
const store = createTeamStore({ teamsDir: path.join(REPO_ROOT, 'teams'), runsDir: path.join(REPO_ROOT, '.team-runs') })
const runner = createTeamRunner({
  runs,
  registry,
  store,
  concurrency: limits.maxConcurrent,
  maxCostUsd: positiveNumber(process.env.TEAM_MAX_COST_USD, 10, 'TEAM_MAX_COST_USD'),
})

// First Ctrl+C cancels the team run (and its agent runs); a second one kills the process.
const interrupt = new AbortController()
process.once('SIGINT', () => interrupt.abort())

runTeamCli(process.argv.slice(2), {
  store,
  registry,
  runner,
  signal: interrupt.signal,
  io: { stdout: (text) => void process.stdout.write(text), stderr: (text) => void process.stderr.write(text) },
}).then((code) => {
  runs.shutdown()
  process.exit(code)
})
