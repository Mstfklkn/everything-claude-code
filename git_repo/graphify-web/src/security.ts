import { createHash, timingSafeEqual } from 'node:crypto'
import path from 'node:path'

const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/** Rejects non-loopback Host headers, which blocks DNS rebinding from web pages. */
export function isLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  const match = hostHeader.toLowerCase().match(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/)
  return match !== null && LOCAL_HOSTNAMES.includes(match[1])
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

/** Constant-time check of an `Authorization: Bearer <token>` header. */
export function tokenMatches(authHeader: string | undefined, token: string): boolean {
  const match = authHeader?.match(/^Bearer (.+)$/)
  return match !== null && match !== undefined && timingSafeEqual(digest(match[1]), digest(token))
}

/** Maps a URL path into `root`; null when it would leave `root`. */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.split(/[\\/]/).includes('..')) return null
  const resolved = path.resolve(root, '.' + path.posix.normalize('/' + decoded))
  return resolved === root || resolved.startsWith(root + path.sep) ? resolved : null
}
