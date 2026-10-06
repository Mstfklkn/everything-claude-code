import { createHash, timingSafeEqual } from 'node:crypto'

const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/** Rejects non-loopback Host headers, which blocks DNS-rebinding from web pages. */
export function isLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  const match = hostHeader.toLowerCase().match(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/)
  return match !== null && LOCAL_HOSTNAMES.includes(match[1])
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

/** Constant-time comparison of two secrets. */
export function tokensMatch(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b))
}

/** Constant-time bearer token check. */
export function isAuthorized(authHeader: string | undefined, token: string): boolean {
  const match = authHeader?.match(/^Bearer (.+)$/)
  if (!match) return false
  return timingSafeEqual(digest(match[1]), digest(token))
}
