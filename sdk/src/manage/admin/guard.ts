import type { IncomingMessage } from 'node:http'

import { createRateLimiter, type RateLimiter } from '../../server/middleware/rate-limit.ts'
import { tokensMatch } from '../../server/middleware/security.ts'
import { ApiError } from '../../server/errors.ts'
import { roleOf } from '../auth/sessions.ts'

export interface Guard {
  /** Requires the administrator key and counts the call against a small budget. */
  admin(req: IncomingMessage): void
  /** Requires the administrator key for a read-only call that the page polls; it does not use the call budget. */
  adminRead(req: IncomingMessage): void
  /** Requires the caller to have said "yes, really" (the page asks in a dialog). */
  confirmed(body: unknown): void
}

/** Checks for the actions that change settings or processes: a second key, a call budget and an explicit confirmation. */
export function createGuard(adminKey: string, limiter: RateLimiter = createRateLimiter({ max: 60, windowMs: 60_000 })): Guard {
  const requireKey = (req: IncomingMessage): void => {
    // The superuser's session is the administrator; the key (never printed any more) still works for direct calls and tests.
    if (roleOf(req) === 'superuser') return
    const key = req.headers['x-admin-key']
    if (typeof key !== 'string' || !tokensMatch(key, adminKey)) throw new ApiError(403, 'Bu işlem süper kullanıcı gerektirir. `superuser` hesabıyla giriş yapın.')
  }
  return {
    adminRead: requireKey,
    admin(req) {
      requireKey(req)
      if (!limiter.allow('admin')) throw new ApiError(429, 'Çok fazla yönetici işlemi; biraz bekleyin.')
    },
    confirmed(body) {
      if (typeof body !== 'object' || body === null || (body as { confirm?: unknown }).confirm !== true) throw new ApiError(400, 'Bu işlem onay gerektirir.')
    },
  }
}
