import path from 'node:path'

import type { LogFn } from '../lib/logger.ts'
import { createFileRunRepository } from './run-file-repo.ts'
import { createInMemoryRunRepository, type RunRepository } from './run-repo.ts'

/**
 * The run store of the API process: on disk in `<root>/.runs` (RUNS_DIR), kept for RUNS_KEEP_DAYS days (default 14),
 * or in memory only with RUNS_TO_FILE=0.
 */
export function runRepositoryFromEnv(root: string, env: Readonly<Record<string, string | undefined>>, log: LogFn): RunRepository {
  if (env.RUNS_TO_FILE === '0') return createInMemoryRunRepository()
  const days = Number(env.RUNS_KEEP_DAYS ?? 14)
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error(`Invalid RUNS_KEEP_DAYS: ${env.RUNS_KEEP_DAYS} (use 1 to 365)`)
  return createFileRunRepository({
    dir: path.resolve(root, env.RUNS_DIR || '.runs'),
    keepDays: days,
    onFailure: (error) => log('warn', 'run history not writable; runs stay in memory', { error: error.message }),
  })
}
