import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createClient, isLoopbackUrl } from '../client/client.ts'
import path from 'node:path'

import { createLogger, loggerOptionsFromEnv } from '../lib/logger.ts'
import { createGraphReader } from '../manage/graphify/reader.ts'
import { createMcpServer } from './server.ts'

// File only: stdout carries the protocol and stderr is the person's terminal.
const log = createLogger({ ...loggerOptionsFromEnv('mcp', path.resolve(import.meta.dirname, '../../..'), process.env), stderr: false })
const DEFAULT_URL = 'http://127.0.0.1:8787'

// stdout carries the MCP protocol, so every message here goes to stderr.
function fail(message: string): never {
  process.stderr.write(`${message}\n`)
  process.exit(2)
}

const token = process.env.AGENT_API_TOKEN
if (!token) fail('AGENT_API_TOKEN is not set. Add it to .env in the repository (see .env.example).')

const baseUrl = process.env.AGENT_API_URL ?? DEFAULT_URL
if (!isLoopbackUrl(baseUrl)) fail(`Refusing to send the token to a non-local server: ${baseUrl}`)

const repoRoot = path.resolve(import.meta.dirname, '../../..')
const graphifyHome = path.join(repoRoot, 'git_repo')

createMcpServer(createClient({ baseUrl, token }), createGraphReader(graphifyHome))
  .connect(new StdioServerTransport())
  .then(() => log('info', 'MCP bridge started', { url: baseUrl }))
  .catch((error: unknown) => {
    log('error', 'MCP bridge failed to start', { error: error instanceof Error ? error.message : String(error) })
    fail('Could not start the MCP bridge.')
  })
