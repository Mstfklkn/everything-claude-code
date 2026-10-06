import { randomBytes } from 'node:crypto'

export interface TicketStoreOptions {
  readonly ttlMs?: number
  readonly now?: () => number
  /** Open tickets kept at once; the oldest are dropped first. */
  readonly max?: number
}

export interface TicketStore {
  /** A new single-use ticket. */
  issue(): string
  /** True exactly once for a valid, unexpired ticket. */
  redeem(ticket: unknown): boolean
}

/** Short-lived single-use tickets: a browser cannot send headers on a WebSocket, so it trades its credentials for one. */
export function createTicketStore({ ttlMs = 10_000, now = Date.now, max = 20 }: TicketStoreOptions = {}): TicketStore {
  const open = new Map<string, number>()

  return {
    issue() {
      const ticket = randomBytes(24).toString('hex')
      open.set(ticket, now() + ttlMs)
      for (const oldest of [...open.keys()].slice(0, Math.max(0, open.size - max))) open.delete(oldest)
      return ticket
    },
    redeem(ticket) {
      if (typeof ticket !== 'string') return false
      const expires = open.get(ticket)
      open.delete(ticket)
      return expires !== undefined && expires >= now()
    },
  }
}
