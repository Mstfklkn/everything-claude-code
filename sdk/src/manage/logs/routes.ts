import { ApiError } from '../../server/errors.ts'
import { createRateLimiter, type RateLimiter } from '../../server/middleware/rate-limit.ts'
import type { LogFn, LogLevel } from '../../lib/logger.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import { LOG_SOURCES } from '../../lib/log-file.ts'
import { isLogLevel, isLogSource, readLogs } from './reader.ts'

/** The events the page may report. Anything else is refused, so the log cannot be filled with free-form entries. */
export const CLIENT_EVENTS: Readonly<Record<string, LogLevel>> = {
  command: 'info',
  'run-start': 'info',
  'run-cancel': 'info',
  'pane-open': 'debug',
  error: 'warn',
}
const MAX_DETAIL = 200

/** For a typed command only its first two words are kept (the command and the agent or kind), never the task text. */
export function detailFor(event: string, raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const kept = event === 'command' ? text.split(/\s+/).slice(0, 2).join(' ') : text
  return kept.slice(0, MAX_DETAIL)
}

/** POST /api/log: events of the browser terminal go into the panel's log. Needs the panel token; limited per minute. */
export function clientLogRoutes(log: LogFn, limiter: RateLimiter = createRateLimiter({ max: 120, windowMs: 60_000 })): readonly Route[] {
  return [
    {
      method: 'POST',
      pattern: /^\/api\/log$/,
      handler: async ({ readBody }) => {
        if (!limiter.allow('client-log')) throw new ApiError(429, 'Çok fazla günlük olayı; biraz bekleyin.')
        const body = (await readBody()) as { event?: unknown; detail?: unknown } | null
        const event = typeof body?.event === 'string' ? body.event : ''
        const level = Object.hasOwn(CLIENT_EVENTS, event) ? CLIENT_EVENTS[event] : undefined
        if (!level) throw new ApiError(400, `"event" şunlardan biri olmalı: ${Object.keys(CLIENT_EVENTS).join(', ')}`)
        log(level, `terminal ${event}`, { channel: 'terminal', event, detail: detailFor(event, body?.detail) })
        return { status: 200, data: { logged: true } }
      },
    },
  ]
}

const MAX_QUERY = 200

/** GET /api/logs: the server log files, read only. Needs the administrator key because the entries describe the machine. */
export function logReadRoutes(logDir: string | undefined, guard: Guard | undefined): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/logs$/,
      handler: ({ req }) => {
        if (!guard) throw new ApiError(404, 'Günlükler yönetici anahtarı olmadan kullanılamaz')
        guard.adminRead(req)
        const query = new URL(req.url ?? '/', 'http://localhost').searchParams
        const source = query.get('source') ?? ''
        const level = query.get('level') ?? ''
        const q = query.get('q') ?? ''
        const limit = query.get('limit')
        if (source !== '' && !isLogSource(source)) throw new ApiError(400, '"source" bilinen bir günlük kaynağı olmalı (api, panel, team, mcp, cli)')
        if (level !== '' && !isLogLevel(level)) throw new ApiError(400, '"level" debug, info, warn veya error olmalı')
        if (q.length > MAX_QUERY) throw new ApiError(400, '"q" çok uzun')
        if (limit !== null && (!/^\d{1,3}$/.test(limit) || Number(limit) < 1)) throw new ApiError(400, '"limit" 1 ile 500 arasında bir sayı olmalı')
        return { status: 200, data: { enabled: logDir !== undefined, sources: LOG_SOURCES, records: logDir ? readLogs(logDir, { source: source || undefined, level: level || undefined, q, limit: limit === null ? undefined : Number(limit) }) : [] } }
      },
    },
  ]
}
