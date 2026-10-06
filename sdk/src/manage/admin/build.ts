import { randomBytes } from 'node:crypto'
import path from 'node:path'

import type { LogFn } from '../../lib/logger.ts'
import { createJobRunner } from '../deps/jobs.ts'
import { createDepsService } from '../deps/npm-info.ts'
import { exec } from '../exec.ts'
import { createApiService } from '../services/api-service.ts'
import { apiUrl, childEnvironment } from '../services/api-env.ts'
import { createMcpRegistration } from '../services/mcp-registration.ts'
import { createProcessManager } from '../services/process-manager.ts'
import { createRepoStatus } from '../services/repo-status.ts'
import { createSettingsStore } from '../settings/store.ts'
import { createTicketStore } from '../terminal/tickets.ts'
import type { AdminDeps } from './routes.ts'

export interface BuildAdminOptions {
  readonly repoRoot: string
  readonly installEnabled: boolean
  readonly env: Readonly<Record<string, string | undefined>>
  readonly log: LogFn
}

async function healthy(url: string): Promise<boolean> {
  const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) })
  return response.ok
}

/** Wires the real services of the console: the saved settings, the agent API process, the MCP registration, git and npm. */
export function buildAdmin({ repoRoot, installEnabled, env, log }: BuildAdminOptions): AdminDeps {
  const settings = createSettingsStore({
    envPath: path.join(repoRoot, '.env'),
    // Both the file and the backup the panel writes next to it must stay out of git.
    isIgnored: async () => {
      const codes = await Promise.all(['.env', '.env.bak'].map(async (file) => (await exec('git', ['-C', repoRoot, 'check-ignore', '-q', file], { timeoutMs: 5000 })).code))
      return codes.every((code) => code === 0) ? true : codes.some((code) => code === 1) ? false : undefined
    },
    log,
  })

  const manager = createProcessManager({
    spec: {
      file: path.join(repoRoot, 'node_modules', '.bin', 'tsx'),
      args: ['--env-file-if-exists=.env', 'sdk/src/server/main.ts'],
      cwd: repoRoot,
      env: childEnvironment(env),
    },
    log,
  })

  const api = createApiService({
    manager,
    healthy,
    url: async () => apiUrl({ url: await settings.value('AGENT_API_URL'), port: await settings.value('AGENT_API_PORT') }),
  })

  return {
    key: randomBytes(24).toString('hex'),
    settings,
    tickets: createTicketStore({ ttlMs: 60_000 }),
    api,
    mcp: createMcpRegistration({ exec, repoRoot }),
    repo: createRepoStatus(repoRoot, exec),
    deps: createDepsService(repoRoot, exec),
    jobs: createJobRunner({ cwd: repoRoot, env: childEnvironment(env), log }),
    installEnabled,
    log,
  }
}
