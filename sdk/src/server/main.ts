import path from 'node:path'

import { defaultLog } from '../lib/logger.ts'
import { streamAgent } from '../lib/run-agent.ts'
import { readProjectSettings } from '../config/project-settings.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { createInMemoryRunRepository } from '../repositories/run-repo.ts'
import { createBatchService } from '../services/batch-service.ts'
import { createRunService } from '../services/run-service.ts'
import { readConfig, readLimits } from './config.ts'
import { createApiServer } from './server.ts'

// Loopback only: the API can read files and run agents, never expose it.
const HOST = '127.0.0.1'
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const AGENTS_DIR = path.join(REPO_ROOT, 'agents')

function main(): void {
  const { token, port } = readConfig(process.env)
  const limits = readLimits(process.env)
  // The token lives only in this process; agents must never inherit it.
  delete process.env.AGENT_API_TOKEN

  const settings = readProjectSettings(path.join(REPO_ROOT, 'project-settings.json'))
  const registry = createDiskRegistry({ agentsDir: AGENTS_DIR, settings })
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry,
    stream: streamAgent,
    timeoutMs: settings.runs.timeoutSeconds * 1000,
    maxConcurrent: limits.maxConcurrent,
    maxQueued: limits.maxQueued,
  })
  const server = createApiServer({ service, registry, token, batches: createBatchService({ runs: service, maxCostUsd: limits.maxBatchCostUsd }) })

  server.on('error', (error) => {
    defaultLog('error', 'server error', { error: error.message })
    process.exit(1)
  })
  server.listen(port, HOST, () => {
    defaultLog('info', 'agent API listening', { url: `http://${HOST}:${port}` })
  })

  const shutdown = () => {
    service.shutdown() // abort running agents so no child processes are orphaned
    server.close(() => process.exit(0))
    server.closeAllConnections()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

try {
  main()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
