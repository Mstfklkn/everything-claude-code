import { writeDirProblem } from '../hooks/path-guard.ts'

const DEFAULT_PORT = 8787
const MIN_TOKEN_LENGTH = 32

export interface ServerConfig {
  readonly token: string
  readonly port: number
}

/** Reads and validates server settings. Throws with an actionable message. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): ServerConfig {
  const token = env.AGENT_API_TOKEN
  if (!token) {
    throw new Error('AGENT_API_TOKEN must be set. Generate one with: openssl rand -hex 24')
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `AGENT_API_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters. Generate one with: openssl rand -hex 24`,
    )
  }

  const port = Number(env.AGENT_API_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid AGENT_API_PORT: ${env.AGENT_API_PORT}`)
  }
  return { token, port }
}

/** AGENT_ALLOW_WRITE: 1 lets a batch started with `write` change files of the repository. Off by default; anything but 0, 1 or empty is a mistake. */
export function readAllowWrite(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env.AGENT_ALLOW_WRITE
  if (raw === undefined || raw === '' || raw === '0') return false
  if (raw === '1') return true
  throw new Error(`Invalid AGENT_ALLOW_WRITE: ${raw} (use 1 to allow writing, or leave it unset)`)
}

/**
 * AGENT_WRITE_DIRS: the folders (comma separated, below the repository) a writing batch may change. Required when writing
 * is on, so no agent ever gets the whole repository. Folders with server code, tests, hooks, scripts or hidden names are refused.
 */
export function readWriteDirs(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  if (!readAllowWrite(env)) return []
  const dirs = (env.AGENT_WRITE_DIRS ?? '').split(',').map((dir) => dir.trim()).filter((dir) => dir !== '')
  if (dirs.length === 0) throw new Error('AGENT_WRITE_DIRS must list the folders agents may write in (for example docs,src/app) when AGENT_ALLOW_WRITE=1')
  for (const dir of dirs) {
    const problem = writeDirProblem(dir)
    if (problem) throw new Error(`Invalid AGENT_WRITE_DIRS entry "${dir}": ${problem}`)
  }
  return dirs
}

export interface RunLimits {
  readonly maxConcurrent: number
  readonly maxQueued: number
  /** Worst-case cost of one batch, in USD. */
  readonly maxBatchCostUsd: number
}

const DEFAULT_LIMITS: RunLimits = { maxConcurrent: 2, maxQueued: 20, maxBatchCostUsd: 8 }
const MAX_CONCURRENT_LIMIT = 8
const MAX_QUEUED_LIMIT = 100

function boundedInt(env: Readonly<Record<string, string | undefined>>, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new Error(`Invalid ${key}: ${raw} (use a whole number from ${min} to ${max})`)
  return value
}

/** The most calls per day any connector may make, whatever its definition says (CONNECTOR_MAX_CALLS_PER_DAY, default 200). */
export const readConnectorCeiling = (env: Readonly<Record<string, string | undefined>>): number => boundedInt(env, 'CONNECTOR_MAX_CALLS_PER_DAY', 200, 1, 10_000)

/** How many runs go at once and how many may wait. Out-of-range values are rejected, not clamped. */
export function readLimits(env: Readonly<Record<string, string | undefined>>): RunLimits {
  return {
    maxConcurrent: boundedInt(env, 'AGENT_MAX_CONCURRENT', DEFAULT_LIMITS.maxConcurrent, 1, MAX_CONCURRENT_LIMIT),
    maxQueued: boundedInt(env, 'AGENT_MAX_QUEUED', DEFAULT_LIMITS.maxQueued, 0, MAX_QUEUED_LIMIT),
    maxBatchCostUsd: boundedInt(env, 'AGENT_MAX_BATCH_USD', DEFAULT_LIMITS.maxBatchCostUsd, 1, 100),
  }
}
