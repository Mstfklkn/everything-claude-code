import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

import type { Role } from './accounts.ts'

export const SESSION_COOKIE = 'panel_session'
const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000
const MAX_SESSIONS = 20

export interface SessionStore {
  /** Starts a session for a role and returns its secret id (only the cookie holds it). */
  create(role: Role): string
  /** The role of a live session, or undefined (unknown, expired). */
  get(id: string): Role | undefined
  destroy(id: string): void
  readonly ttlMs: number
}

interface Stored {
  readonly role: Role
  readonly expiresAt: number
}

const digest = (id: string): string => createHash('sha256').update(id).digest('hex')

/** Sessions kept in memory under the hash of their id, so a memory dump or a log never holds a usable id. */
export function createSessionStore(options: { readonly ttlMs?: number; readonly now?: () => number } = {}): SessionStore {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  const now = options.now ?? Date.now
  let sessions: ReadonlyMap<string, Stored> = new Map()

  const alive = (entries: ReadonlyMap<string, Stored>): ReadonlyMap<string, Stored> => new Map([...entries].filter(([, session]) => session.expiresAt > now()))

  return {
    ttlMs,
    create(role) {
      const id = randomBytes(32).toString('hex')
      // Expired sessions go first; past the limit the oldest ones leave, so the table cannot grow without bound.
      const kept = [...alive(sessions)].slice(-(MAX_SESSIONS - 1))
      sessions = new Map([...kept, [digest(id), { role, expiresAt: now() + ttlMs }]])
      return id
    },
    get(id) {
      const session = sessions.get(digest(id))
      return session && session.expiresAt > now() ? session.role : undefined
    },
    destroy(id) {
      sessions = new Map([...sessions].filter(([key]) => key !== digest(id)))
    },
  }
}

/** The value of one cookie of a Cookie header. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return undefined
}

const ATTRIBUTES = 'Path=/; HttpOnly; SameSite=Strict'
export const sessionCookie = (id: string, ttlMs: number): string => `${SESSION_COOKIE}=${id}; ${ATTRIBUTES}; Max-Age=${Math.floor(ttlMs / 1000)}`
export const clearedCookie = (): string => `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`

// The role of the session that made a request, set once at the start of the request and read by the guards.
const roles = new WeakMap<IncomingMessage, Role>()
export const markRole = (req: IncomingMessage, role: Role): void => void roles.set(req, role)
export const roleOf = (req: IncomingMessage): Role | undefined => roles.get(req)
