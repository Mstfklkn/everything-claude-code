import path from 'node:path'

import { createLogger, loggerOptionsFromEnv } from '../lib/logger.ts'
import { streamAgent } from '../lib/run-agent.ts'
import { readProjectSettings } from '../config/project-settings.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { runRepositoryFromEnv } from '../repositories/from-env.ts'
import { createBatchService } from '../services/batch-service.ts'
import { createConnectorService } from '../connectors/service.ts'
import { createHttpsRequester } from '../connectors/egress.ts'
import { createModelCatalog } from '../config/model-catalog.ts'
import { createRunService } from '../services/run-service.ts'
import { readAllowWrite, readWriteDirs, readConfig, readConnectorCeiling, readLimits } from './config.ts'
import { createApiServer } from './server.ts'

// Loopback only: the API can read files and run agents, never expose it.
const HOST = '127.0.0.1'
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const AGENTS_DIR = path.join(REPO_ROOT, 'agents')

function main(): void {
  const log = createLogger(loggerOptionsFromEnv('api', REPO_ROOT, process.env))
  const { token, port } = readConfig(process.env)
  const limits = readLimits(process.env)
  // The token lives only in this process; agents must never inherit it.
  delete process.env.AGENT_API_TOKEN

  const settings = readProjectSettings(path.join(REPO_ROOT, 'project-settings.json'))
  const registry = createDiskRegistry({ agentsDir: AGENTS_DIR, settings })
  const models = createModelCatalog({ file: path.join(REPO_ROOT, 'model-catalog.json') })
  const connectors = createConnectorService({ dir: path.join(REPO_ROOT, 'connectors'), stateFile: path.join(REPO_ROOT, 'connector-settings.json'), usageFile: path.join(REPO_ROOT, 'connector-usage.json'), maxPerDay: readConnectorCeiling(process.env), env: () => process.env, requester: createHttpsRequester(), log })
  const service = createRunService({
    models,
    repo: runRepositoryFromEnv(REPO_ROOT, process.env, log),
    registry,
    stream: streamAgent,
    timeoutMs: settings.runs.timeoutSeconds * 1000,
    maxConcurrent: limits.maxConcurrent,
    maxQueued: limits.maxQueued,
    log,
  })
  const server = createApiServer({ service, registry, token, log, models, connectors, batches: createBatchService({ runs: service, maxCostUsd: limits.maxBatchCostUsd, ...(readAllowWrite(process.env) && { writeRoot: REPO_ROOT, writeDirs: readWriteDirs(process.env) }) }) })

  server.on('error', (error) => {
    log('error', 'server error', { error: error.message })
    process.exit(1)
  })
  server.listen(port, HOST, () => {
    log('info', 'agent API listening', { url: `http://${HOST}:${port}`, maxConcurrent: limits.maxConcurrent, maxQueued: limits.maxQueued })
  })

  const shutdown = () => {
    log('info', 'agent API stopping')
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
