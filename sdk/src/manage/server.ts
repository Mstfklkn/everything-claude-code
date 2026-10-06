import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'

import type { AgentClient } from '../client/client.ts'
import { defaultLog, type LogFn } from '../lib/logger.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import { ApiError } from '../server/errors.ts'
import { readJsonBody } from '../server/middleware/body.ts'
import { createRateLimiter } from '../server/middleware/rate-limit.ts'
import { isAuthorized, isLocalHost } from '../server/middleware/security.ts'
import { matchRoute } from '../server/router.ts'
import type { ItemStore } from './items.ts'
import { createManageRoutes } from './routes.ts'
import { staticRoutes } from './static.ts'

export interface RateLimit {
  readonly max: number
  readonly windowMs: number
}

export interface ManageServerOptions {
  readonly store: ItemStore
  readonly registry: AgentRegistry
  /** Client of the local agent API. Without it the run routes answer 503. */
  readonly client?: AgentClient
  /** Per-start secret the browser sends as a bearer token. */
  readonly token: string
  readonly log?: LogFn
  readonly maxBodyBytes?: number
  readonly rateLimit?: RateLimit
  readonly anonRateLimit?: RateLimit
}

const UI_DIR = fileURLToPath(new URL('./ui/', import.meta.url))
const RATE_KEY = 'loopback'
const WRITE_METHODS: readonly string[] = ['POST', 'PUT', 'PATCH', 'DELETE']

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function pathnameOf(target: string | undefined): string {
  try {
    return new URL(target ?? '/', 'http://localhost').pathname
  } catch {
    throw new ApiError(400, 'Malformed request target')
  }
}

/** Writes must come from this very page: same Origin as Host (when sent) and a JSON body. */
function checkWrite(req: IncomingMessage): void {
  const { origin, host } = req.headers
  if (origin !== undefined && origin !== `http://${host}`) throw new ApiError(403, 'Forbidden origin')
  if (!(req.headers['content-type'] ?? '').startsWith('application/json') && req.method !== 'DELETE') {
    throw new ApiError(415, 'Content-Type must be application/json')
  }
}

function createHandler(options: ManageServerOptions) {
  const routes = [...staticRoutes(UI_DIR), ...createManageRoutes(options)]
  const maxBodyBytes = options.maxBodyBytes ?? 256 * 1024
  const authLimiter = createRateLimiter(options.rateLimit ?? { max: 300, windowMs: 60_000 })
  const anonLimiter = createRateLimiter(options.anonRateLimit ?? { max: 20, windowMs: 60_000 })

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isLocalHost(req.headers.host)) throw new ApiError(403, 'Forbidden host')
    const authed = isAuthorized(req.headers.authorization, options.token)
    const match = matchRoute(routes, req.method ?? 'GET', pathnameOf(req.url))
    // The panel's own files are public and cheap; they must not eat the budget meant for probing requests.
    const publicFile = match.kind === 'found' && match.route.public === true
    if (!publicFile && !(authed ? authLimiter : anonLimiter).allow(RATE_KEY)) throw new ApiError(429, 'Rate limit exceeded')

    if (!authed && !(match.kind === 'found' && match.route.public)) throw new ApiError(401, 'Unauthorized')
    if (match.kind === 'not-found') throw new ApiError(404, 'Not found')
    if (match.kind === 'method-not-allowed') throw new ApiError(405, 'Method not allowed')
    if (WRITE_METHODS.includes(req.method ?? '')) checkWrite(req)

    const result = await match.route.handler({
      req,
      res,
      params: match.params,
      readBody: () => readJsonBody(req, maxBodyBytes),
    })
    if (result !== 'handled') sendJson(res, result.status, { success: true, data: result.data })
  }
}

function reportError(res: ServerResponse, error: unknown, requestId: string, log: LogFn): void {
  if (res.headersSent) {
    res.end()
    return
  }
  if (error instanceof ApiError) {
    if (error.statusCode === 413) res.setHeader('connection', 'close')
    sendJson(res, error.statusCode, { success: false, error: error.message })
    return
  }
  log('error', 'unhandled error', { requestId, error: error instanceof Error ? error.message : String(error) })
  sendJson(res, 500, { success: false, error: 'Internal server error' })
}

/** Builds the (not yet listening) management server. Bind it to a loopback address only. */
export function createManageServer(options: ManageServerOptions): Server {
  const log = options.log ?? defaultLog
  const handle = createHandler(options)

  return createServer((req, res) => {
    const requestId = randomUUID()
    const startedAt = Date.now()
    res.setHeader('x-request-id', requestId)
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value)

    res.on('finish', () => {
      log('info', 'request', {
        requestId,
        method: req.method,
        path: (req.url ?? '').split('?')[0],
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      })
    })
    handle(req, res).catch((error: unknown) => reportError(res, error, requestId, log))
  })
}
