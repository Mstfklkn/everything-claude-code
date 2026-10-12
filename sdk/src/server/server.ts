import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { defaultLog, requestLogLevel, type LogFn } from '../lib/logger.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import type { ConnectorService } from '../connectors/service.ts'
import type { ModelCatalog } from '../config/model-catalog.ts'
import type { BatchService } from '../services/batch-service.ts'
import type { RunService } from '../services/run-service.ts'
import { ApiError } from './errors.ts'
import { readJsonBody } from './middleware/body.ts'
import { createRateLimiter } from './middleware/rate-limit.ts'
import { isAuthorized, isLocalHost } from './middleware/security.ts'
import { matchRoute } from './router.ts'
import { createRoutes } from './routes/index.ts'

export interface RateLimitOptions {
  readonly max: number
  readonly windowMs: number
}

export interface ApiServerOptions {
  readonly service: RunService
  /** Adds the /batches routes (several runs at once). */
  readonly batches?: BatchService
  /** Adds GET /models. */
  readonly models?: Pick<ModelCatalog, 'list'>
  /** Adds the /connectors routes (outside services described by definition files). */
  readonly connectors?: Pick<ConnectorService, 'list' | 'call'>
  readonly registry: AgentRegistry
  readonly token: string
  readonly log?: LogFn
  readonly maxBodyBytes?: number
  /** Budget for authenticated requests that change something (POST, DELETE). */
  readonly rateLimit?: RateLimitOptions
  /** Budget for authenticated reads (GET), which the panel polls. Defaults to five times `rateLimit`. */
  readonly readRateLimit?: RateLimitOptions
  /** Smaller budget for requests without a valid token, so they cannot starve real clients. */
  readonly anonRateLimit?: RateLimitOptions
}

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

// Every client is local, so one bucket per tier is enough (and cannot be dodged by source address).
const RATE_KEY = 'loopback'

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
} as const

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', ...SECURITY_HEADERS })
  res.end(JSON.stringify(payload))
}

function parsePathname(target: string | undefined): string {
  try {
    return new URL(target ?? '/', 'http://localhost').pathname
  } catch {
    throw new ApiError(400, 'Malformed request target')
  }
}

function createHandler(options: ApiServerOptions): Handler {
  const { service, registry, token } = options
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024
  const writeBudget = options.rateLimit ?? { max: 120, windowMs: 60_000 }
  const authLimiter = createRateLimiter(writeBudget)
  const readLimiter = createRateLimiter(options.readRateLimit ?? { max: writeBudget.max * 5, windowMs: writeBudget.windowMs })
  const anonLimiter = createRateLimiter(options.anonRateLimit ?? { max: 20, windowMs: 60_000 })
  const routes = createRoutes({ service, registry, log: options.log ?? defaultLog, batches: options.batches, models: options.models, connectors: options.connectors })

  return async (req, res) => {
    if (!isLocalHost(req.headers.host)) throw new ApiError(403, 'Forbidden host')

    const authed = isAuthorized(req.headers.authorization, token)
    const isRead = req.method === 'GET' || req.method === 'HEAD'
    const limiter = !authed ? anonLimiter : isRead ? readLimiter : authLimiter
    if (!limiter.allow(RATE_KEY)) throw new ApiError(429, 'Rate limit exceeded')

    const match = matchRoute(routes, req.method ?? 'GET', parsePathname(req.url))
    // Unauthenticated callers get 401 for everything but public routes, so they cannot probe which routes exist.
    if (!authed && !(match.kind === 'found' && match.route.public)) {
      throw new ApiError(401, 'Unauthorized')
    }
    if (match.kind === 'not-found') throw new ApiError(404, 'Not found')
    if (match.kind === 'method-not-allowed') throw new ApiError(405, 'Method not allowed')

    const result = await match.route.handler({
      req,
      res,
      params: match.params,
      readBody: () => readJsonBody(req, maxBodyBytes),
    })
    if (result !== 'handled') {
      sendJson(res, result.status, { success: true, data: result.data })
    }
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
  log('error', 'unhandled error', {
    requestId,
    error: error instanceof Error ? error.message : String(error),
  })
  sendJson(res, 500, { success: false, error: 'Internal server error' })
}

/** Builds the (not yet listening) HTTP server. Bind it to a loopback address only. */
export function createApiServer(options: ApiServerOptions): Server {
  const log = options.log ?? defaultLog
  const handle = createHandler(options)

  return createServer((req, res) => {
    const requestId = randomUUID()
    const startedAt = Date.now()
    res.setHeader('x-request-id', requestId)

    res.on('finish', () => {
      log(requestLogLevel(req.method, res.statusCode), 'request', {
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
