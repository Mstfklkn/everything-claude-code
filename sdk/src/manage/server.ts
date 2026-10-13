import { graphifyWebAssets, loadPins, type Pins, type WebStatus } from './graphify/assets.ts'
import { graphifyRoutes } from './graphify/routes.ts'
import type { GraphifyService } from './graphify/service.ts'
import { teamRoutes } from './teams/routes.ts'
import type { TeamsService } from './teams/service.ts'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'

import type { AgentClient } from '../client/client.ts'
import { defaultLog, requestLogLevel, type LogFn } from '../lib/logger.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import { ApiError } from '../server/errors.ts'
import { readJsonBody } from '../server/middleware/body.ts'
import { createRateLimiter } from '../server/middleware/rate-limit.ts'
import { isAuthorized, isLocalHost } from '../server/middleware/security.ts'
import { matchRoute, type Route } from '../server/router.ts'
import type { ItemStore } from './items.ts'
import { createAdminRoutes, type AdminDeps } from './admin/routes.ts'
import { createGuard } from './admin/guard.ts'
import type { Account } from './auth/accounts.ts'
import { loginRoutes } from './auth/routes.ts'
import { cookieValue, createSessionStore, markRole, SESSION_COOKIE, type SessionStore } from './auth/sessions.ts'
import { clientLogRoutes, logReadRoutes } from './logs/routes.ts'
import { createManageRoutes } from './routes.ts'
import { studioRoutes } from './studio.ts'
import type { ProjectPaths } from './project/paths.ts'
import type { GitInfo } from './git-info.ts'
import { projectRoutes } from './project/routes.ts'
import type { AiRunner } from '../generator/ai.ts'
import { staticRoutes, type Asset } from './static.ts'
import { createRequire } from 'node:module'
import path from 'node:path'
import { attachShellGateway, type ShellOptions } from './terminal/gateway.ts'
import { shellRoutes } from './terminal/routes.ts'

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
  /** Present only when the shell was switched on at startup and passed its safety checks. */
  readonly shell?: ShellOptions
  /** Settings, process control, MCP registration and dependency management. Absent in tests that do not need it. */
  readonly admin?: AdminDeps
  /** Folder of the panel's own log files, for the log view. Absent when file logging is off. */
  readonly logDir?: string
  /** The accounts the sign-in accepts. Without any, nobody can sign in. */
  readonly accounts?: readonly Account[]
  /** Called after every successful sign-in (it starts OmniRoute). Its result and errors never reach the person. */
  readonly onSignIn?: () => Promise<unknown>
  /** Where the sessions live. Default: a new in-memory store. */
  readonly sessions?: SessionStore
  /** The model runner for the panel's AI features. Present only with --allow-ai (and the administrator key). */
  readonly ai?: AiRunner
  /** The most one AI request can spend (a draft plus one repair), shown before the person confirms. */
  readonly aiMaxCostUsd?: number
  /** The project's own files (settings, rules, hooks, MCP catalog). Absent in tests that do not need them. */
  readonly project?: ProjectPaths
  /** git status and diff for the project's files. */
  readonly git?: GitInfo
  /** Hooks and MCP catalog may be edited (--allow-config-edit). */
  readonly configEdit?: boolean
  /** Team runs: reading always, planning and running with --allow-teams. */
  readonly teams?: TeamsService
  /** Graphify graphs: reading always, generating with --allow-graphify. */
  readonly graphify?: GraphifyService
  /** Folder of the standalone graphify-web site, whose scripts the Graphify page loads. */
  readonly graphifyWebDir?: string
  /** The SHA-256 of each file of that folder the panel may serve. Default: web-pins.json next to graphify/assets.ts, which `npm run sdk:graphify-pin` writes. */
  readonly graphifyWebPins?: Pins
}

const UI_DIR = fileURLToPath(new URL('./ui/', import.meta.url))
const WEB_PINS_FILE = fileURLToPath(new URL('./graphify/web-pins.json', import.meta.url))
const RATE_KEY = 'loopback'
const MAX_SHELL_SESSIONS = 2
const WRITE_METHODS: readonly string[] = ['POST', 'PUT', 'PATCH', 'DELETE']

const BASE_POLICY = ["default-src 'none'", "script-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]

/**
 * Scripts only ever come from the panel itself. The terminal library adds <style>
 * elements and needs a WebSocket, so while the shell is on the policy allows inline
 * styles and same-host WebSockets (written out because some browsers do not match
 * ws: against 'self'). That is all that changes.
 */
function securityHeaders(shell: boolean): Readonly<Record<string, string>> {
  const policy = shell
    ? [...BASE_POLICY, "style-src 'self' 'unsafe-inline'", "connect-src 'self' ws://127.0.0.1:* ws://localhost:*"]
    : [...BASE_POLICY, "style-src 'self'", "connect-src 'self'"]
  return {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': policy.join('; '),
  }
}

const require = createRequire(import.meta.url)

function vendorAssets(): readonly Asset[] {
  const xtermLib = path.dirname(require.resolve('@xterm/xterm'))
  const fitLib = path.dirname(require.resolve('@xterm/addon-fit'))
  return [
    { url: '/vendor/xterm.js', file: path.join(xtermLib, 'xterm.js'), type: 'text/javascript; charset=utf-8' },
    { url: '/vendor/xterm.css', file: path.join(xtermLib, '..', 'css', 'xterm.css'), type: 'text/css; charset=utf-8' },
    { url: '/vendor/addon-fit.js', file: path.join(fitLib, 'addon-fit.js'), type: 'text/javascript; charset=utf-8' },
  ]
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
function checkWrite(req: IncomingMessage, withSession: boolean): void {
  const { origin, host } = req.headers
  if (origin !== undefined && origin !== `http://${host}`) throw new ApiError(403, 'Forbidden origin')
  // A browser always names its origin on a write. A write that rides on a session cookie without one is refused.
  if (withSession && origin === undefined) throw new ApiError(403, 'Origin required')
  if (!(req.headers['content-type'] ?? '').startsWith('application/json') && req.method !== 'DELETE') {
    throw new ApiError(415, 'Content-Type must be application/json')
  }
}

/** What the panel offers, worked out once from what it was started with. Anything that needs the administrator routes is off without them. */
export function capabilitiesOf(options: ManageServerOptions) {
  const hasAdmin = options.admin !== undefined
  return {
    aiEnabled: options.ai !== undefined && hasAdmin,
    configEditEnabled: options.configEdit === true && hasAdmin,
    shellEnabled: options.shell !== undefined,
    adminEnabled: hasAdmin,
    installEnabled: options.admin?.installEnabled === true,
    teamsEnabled: options.teams?.writable === true && hasAdmin,
    modelsSyncEnabled: options.admin?.modelSync !== undefined,
  }
}

/** The graphify view's files, served only while they are what was pinned. A refusal is logged. */
function webOf(options: ManageServerOptions): WebStatus {
  if (!options.graphifyWebDir) return { assets: [], available: false }
  const web = graphifyWebAssets(options.graphifyWebDir, options.graphifyWebPins ?? loadPins(WEB_PINS_FILE))
  if (!web.available) (options.log ?? defaultLog)('error', 'graphify view not served', { reason: web.problem })
  return web
}

/** Every route of the panel, in the order they are tried. One guard serves all the routes that need the administrator. */
function buildRoutes(options: ManageServerOptions, sessions: SessionStore): readonly Route[] {
  const log = options.log ?? defaultLog
  const web = webOf(options)
  const { admin } = options
  const guard = admin ? createGuard(admin.key) : undefined
  const git = options.git ?? { status: async () => 'unknown' as const, diff: async () => '' }
  return [
    ...loginRoutes(options.accounts ?? [], sessions, log, undefined, options.onSignIn),
    ...clientLogRoutes(log),
    ...logReadRoutes(options.logDir, guard),
    ...staticRoutes(UI_DIR, [...(options.shell ? vendorAssets() : []), ...web.assets]),
    ...createManageRoutes({ ...options, ...capabilitiesOf(options), aiMaxCostUsd: options.aiMaxCostUsd ?? 1 }),
    ...(admin ? createAdminRoutes(admin, options.store, options.client) : []),
    ...(options.project && admin ? projectRoutes({ paths: options.project, admin, configEdit: options.configEdit === true, git }) : []),
    ...(options.teams ? teamRoutes(options.teams, guard) : []),
    ...(options.graphify ? graphifyRoutes(options.graphify, guard, web) : []),
    ...studioRoutes({ store: options.store, ai: admin ? options.ai : undefined, guard }),
    ...shellRoutes(options.shell, MAX_SHELL_SESSIONS),
  ]
}

function createHandler(options: ManageServerOptions) {
  const sessions = options.sessions ?? createSessionStore()
  const routes = buildRoutes(options, sessions)
  const maxBodyBytes = options.maxBodyBytes ?? 256 * 1024
  const authLimiter = createRateLimiter(options.rateLimit ?? { max: 300, windowMs: 60_000 })
  const anonLimiter = createRateLimiter(options.anonRateLimit ?? { max: 20, windowMs: 60_000 })

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isLocalHost(req.headers.host)) throw new ApiError(403, 'Forbidden host')
    // Two ways in: the session cookie of a signed-in person, or the bearer token (never printed: tests and direct calls).
    const role = sessions.get(cookieValue(req.headers.cookie, SESSION_COOKIE) ?? '')
    if (role) markRole(req, role)
    const authed = role !== undefined || isAuthorized(req.headers.authorization, options.token)
    const match = matchRoute(routes, req.method ?? 'GET', pathnameOf(req.url))
    // The panel's own files are public and cheap; they must not eat the budget meant for probing requests.
    const publicFile = match.kind === 'found' && match.route.public === true
    if (!publicFile && !(authed ? authLimiter : anonLimiter).allow(RATE_KEY)) throw new ApiError(429, 'Rate limit exceeded')

    if (!authed && !(match.kind === 'found' && match.route.public)) throw new ApiError(401, 'Unauthorized')
    if (match.kind === 'not-found') throw new ApiError(404, 'Not found')
    if (match.kind === 'method-not-allowed') throw new ApiError(405, 'Method not allowed')
    if (WRITE_METHODS.includes(req.method ?? '')) checkWrite(req, role !== undefined)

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
  const headers = securityHeaders(options.shell !== undefined)

  const server = createServer((req, res) => {
    const requestId = randomUUID()
    const startedAt = Date.now()
    res.setHeader('x-request-id', requestId)
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)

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
  if (options.shell) attachShellGateway(server, options.shell)
  return server
}
