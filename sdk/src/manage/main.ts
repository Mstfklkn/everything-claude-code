import { randomBytes } from 'node:crypto'
import path from 'node:path'

import { createClient, isLoopbackUrl } from '../client/client.ts'
import { defaultLog } from '../lib/logger.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { readManageConfig } from './config.ts'
import { createGitInfo } from './git-info.ts'
import { createItemStore } from './items.ts'
import { createManageServer } from './server.ts'

// Loopback only: the panel edits files in this repository, never expose it.
const HOST = '127.0.0.1'
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

function main(): void {
  const config = readManageConfig(process.env)
  // Agents are never started from this process, so they cannot inherit the token.
  delete process.env.AGENT_API_TOKEN

  if (config.agentToken && !isLoopbackUrl(config.agentUrl)) {
    throw new Error(`Refusing to send the agent API token to a non-local server: ${config.agentUrl}`)
  }
  const client = config.agentToken ? createClient({ baseUrl: config.agentUrl, token: config.agentToken }) : undefined

  // A fresh secret per start. It travels in the URL fragment, which browsers never send to the server.
  const token = randomBytes(24).toString('hex')
  const server = createManageServer({
    store: createItemStore({ root: REPO_ROOT, git: createGitInfo(REPO_ROOT) }),
    registry: createDiskRegistry({ agentsDir: path.join(REPO_ROOT, 'agents') }),
    client,
    token,
  })

  server.on('error', (error) => {
    defaultLog('error', 'server error', { error: error.message })
    process.exit(1)
  })
  server.listen(config.port, HOST, () => {
    defaultLog('info', 'management panel listening', { url: `http://${HOST}:${config.port}`, runsEnabled: client !== undefined })
    process.stderr.write(`\nOpen this address in your browser (the key is valid until you stop the server):\n  http://${HOST}:${config.port}/#token=${token}\n\n`)
  })

  const shutdown = () => {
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
