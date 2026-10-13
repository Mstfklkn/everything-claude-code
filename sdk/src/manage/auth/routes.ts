import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import { authenticate, type Account } from './accounts.ts'
import { clearedCookie, cookieValue, roleOf, SESSION_COOKIE, sessionCookie, type SessionStore } from './sessions.ts'

const MAX_FIELD_LENGTH = 200
const MAX_FAILURES = 10
const WINDOW_MS = 60_000

/**
 * The sign-in routes. `POST /api/login` is public (there is no session to show before it) but limited, because it
 * takes a password: only failed tries count, ten of them in a minute stop the answers. A right password starts a
 * session and sets its cookie (HttpOnly, SameSite=Strict); the role lives on the server. `GET /api/session` tells the
 * page whether it already has one, and `POST /api/logout` ends it.
 */
export function loginRoutes(accounts: readonly Account[], sessions: SessionStore, log: LogFn = () => {}, now: () => number = Date.now, onSignIn?: () => Promise<unknown>): readonly Route[] {
  let failures: readonly number[] = []
  const recent = (): readonly number[] => failures.filter((at) => now() - at < WINDOW_MS)
  return [
    {
      method: 'POST',
      pattern: /^\/api\/login$/,
      public: true,
      handler: async ({ req, res, readBody }) => {
        failures = recent()
        if (failures.length >= MAX_FAILURES) {
          log('warn', 'login rate limited', { channel: 'auth' })
          throw new ApiError(429, 'Çok fazla giriş denemesi; biraz bekleyin.')
        }
        const body = (await readBody()) as { username?: unknown; password?: unknown } | null
        const { username, password } = body ?? {}
        if (typeof username !== 'string' || typeof password !== 'string' || username.length > MAX_FIELD_LENGTH || password.length > MAX_FIELD_LENGTH) {
          throw new ApiError(400, 'Kullanıcı adı ve şifre gerekli.')
        }
        const role = authenticate(accounts, username, password)
        // The name and the password are never logged: a mistyped password often is another password.
        if (!role) {
          failures = [...recent(), now()]
          log('warn', 'login failed', { channel: 'auth' })
          throw new ApiError(401, 'Kullanıcı adı ya da şifre yanlış.')
        }
        // A new session for every sign-in: an id that was known before the sign-in is never reused.
        const previous = cookieValue(req.headers.cookie, SESSION_COOKIE)
        if (previous) sessions.destroy(previous)
        res.setHeader('set-cookie', sessionCookie(sessions.create(role), sessions.ttlMs))
        log('info', 'login succeeded', { channel: 'auth', role })
        // After the answer is decided: whatever the hook does (it may start a process) can never fail a sign-in.
        if (onSignIn) void onSignIn().catch(() => {})
        return { status: 200, data: { role } }
      },
    },
    { method: 'GET', pattern: /^\/api\/session$/, public: true, handler: ({ req }) => ({ status: 200, data: { role: roleOf(req) ?? null } }) },
    {
      method: 'POST',
      pattern: /^\/api\/logout$/,
      public: true,
      handler: ({ req, res }) => {
        const id = cookieValue(req.headers.cookie, SESSION_COOKIE)
        if (id) sessions.destroy(id)
        res.setHeader('set-cookie', clearedCookie())
        log('info', 'logout', { channel: 'auth', role: roleOf(req) })
        return { status: 200, data: { role: null } }
      },
    },
  ]
}
