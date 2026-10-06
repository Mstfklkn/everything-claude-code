import { defaultLog } from '../lib/logger.ts'
import { streamAgent } from '../lib/run-agent.ts'
import { createRegistry } from '../registry/agents.ts'
import { createInMemoryRunRepository } from '../repositories/run-repo.ts'
import { createRunService } from '../services/run-service.ts'
import { readConfig } from './config.ts'
import { createApiServer } from './server.ts'

// Loopback only: the API can read files and run agents, never expose it.
const HOST = '127.0.0.1'

function main(): void {
  const { token, port } = readConfig(process.env)
  // The token lives only in this process; agents must never inherit it.
  delete process.env.AGENT_API_TOKEN

  const registry = createRegistry()
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry,
    stream: streamAgent,
  })
  const server = createApiServer({ service, registry, token })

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
