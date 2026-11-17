import dns from 'node:dns'
import https from 'node:https'
import net from 'node:net'

export interface EgressRequest {
  /** A public DNS name, checked by `isAllowedHost`. */
  readonly host: string
  readonly method: 'GET' | 'POST'
  /** Path and query, already built. */
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
  readonly timeoutMs: number
  readonly maxBytes: number
  readonly signal?: AbortSignal
}

export interface EgressResponse {
  readonly status: number
  readonly body: string
}

/** The only way this code reaches the network: one HTTPS request to one public host. */
export type Requester = (request: EgressRequest) => Promise<EgressResponse>

/** Failure of the transport itself; the message is fixed text and never carries a header, a key or a body. */
export class EgressError extends Error {
  readonly kind: 'refused' | 'timeout' | 'too-large' | 'failed'

  constructor(kind: EgressError['kind'], message: string) {
    super(message)
    this.kind = kind
    this.name = 'EgressError'
  }
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const LOCAL_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home', '.corp', '.intranet', '.arpa']

/** A public DNS name: lower case, at least two labels, no IP address, port, user or path. */
export function isAllowedHost(host: string): boolean {
  if (host.length === 0 || host.length > 253 || host !== host.toLowerCase()) return false
  if (net.isIP(host) !== 0 || /^[\d.]+$/.test(host)) return false
  const labels = host.split('.')
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false
  // A real top-level name has a letter in it; "0x7f.1" and "127.1" are number forms that a resolver may read as an address.
  if (!/[a-z]/.test(labels[labels.length - 1])) return false
  return !LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix)) && host !== 'localhost'
}

const v4 = (address: string): number[] => address.split('.').map(Number)

function isPublicV4(address: string): boolean {
  const [a, b, c] = v4(address)
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 88 && c === 99) return false // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

/** True only for an address on the public internet. Loopback, private, link-local, multicast and reserved ranges are not. */
export function isPublicAddress(address: string): boolean {
  const kind = net.isIP(address)
  if (kind === 4) return isPublicV4(address)
  if (kind !== 6) return false
  const lower = address.toLowerCase()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return isPublicV4(mapped[1])
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (mappedHex) {
    const high = parseInt(mappedHex[1], 16)
    const low = parseInt(mappedHex[2], 16)
    return isPublicV4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }
  // Only global unicast, 2000::/3, can be public: everything else (loopback, v4-compatible, unique local, link local,
  // site local, multicast, NAT64 ...) is out, whatever way it is written. The name is normalised first.
  const [first = '', second = ''] = new URL(`http://[${address}]`).hostname.slice(1, -1).split(':')
  if ((parseInt(first || '0', 16) & 0xe000) !== 0x2000) return false
  if (first === '2001' && (second === '' || second === '0' || second === 'db8')) return false // Teredo, documentation
  return first !== '2002' // 6to4
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void
type LookupFn = (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => void

/**
 * A DNS lookup that fails when ANY answer is not a public address. It runs at connect time, on the address the socket
 * really uses, so a name that changes its answer between a check and the connection cannot reach a private address.
 */
export function guardedLookup(inner: (hostname: string, options: dns.LookupOptions, callback: (error: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void) => void = (hostname, options, callback) => dns.lookup(hostname, { ...options, all: true }, callback as never)): LookupFn {
  return (hostname, options, callback) => {
    inner(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error)
      if (addresses.length === 0 || !addresses.every((entry) => isPublicAddress(entry.address))) {
        return callback(Object.assign(new Error('address refused'), { code: 'EREFUSED' }) as NodeJS.ErrnoException)
      }
      return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family)
    })
  }
}

export interface HttpsRequesterOptions {
  /** For tests only: another DNS lookup (must return public addresses in production). */
  readonly lookup?: LookupFn
  /** For tests only: a certificate authority to trust. */
  readonly ca?: string
  /** For tests only: another port than 443. */
  readonly port?: number
}

/**
 * The real requester. HTTPS with normal certificate checks, one request, no redirects followed, no proxy, a hard
 * time limit and a hard size limit. Errors carry fixed text only.
 */
export function createHttpsRequester(options: HttpsRequesterOptions = {}): Requester {
  const lookup = options.lookup ?? guardedLookup()
  return (request) =>
    new Promise<EgressResponse>((resolve, reject) => {
      if (!isAllowedHost(request.host)) return reject(new EgressError('refused', 'host refused'))
      if (request.signal?.aborted) return reject(new EgressError('failed', 'request cancelled'))
      let settled = false
      const finish = (action: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        request.signal?.removeEventListener('abort', onAbort)
        action()
      }
      const req = https.request(
        { host: request.host, port: options.port ?? 443, method: request.method, path: request.path, headers: request.headers, agent: false, rejectUnauthorized: true, lookup: lookup as never, ...(options.ca && { ca: options.ca }) },
        (res) => {
          const chunks: Buffer[] = []
          let size = 0
          res.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > request.maxBytes) {
              finish(() => reject(new EgressError('too-large', 'response too large')))
              req.destroy()
              return
            }
            chunks.push(chunk)
          })
          res.on('end', () => finish(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })))
          res.on('error', () => finish(() => reject(new EgressError('failed', 'request failed'))))
        },
      )
      const timer = setTimeout(() => {
        finish(() => reject(new EgressError('timeout', 'request timed out')))
        req.destroy()
      }, request.timeoutMs)
      const onAbort = (): void => {
        finish(() => reject(new EgressError('failed', 'request cancelled')))
        req.destroy()
      }
      req.on('error', (error: NodeJS.ErrnoException) => finish(() => reject(error.code === 'EREFUSED' ? new EgressError('refused', 'address refused') : new EgressError('failed', 'request failed'))))
      request.signal?.addEventListener('abort', onAbort, { once: true })
      req.end(request.body)
    })
}
