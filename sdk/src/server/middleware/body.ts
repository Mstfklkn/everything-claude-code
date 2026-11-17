import type { IncomingMessage } from 'node:http'

import { ApiError } from '../errors.ts'

/**
 * Reads a JSON body. Fails with 413 as soon as `limitBytes` is exceeded and
 * stops buffering; the server then closes the connection after responding.
 */
export function readJsonBody(req: IncomingMessage, limitBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }

    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limitBytes) {
        settle(() => reject(new ApiError(413, `Body exceeds ${limitBytes} bytes`)))
        return
      }
      chunks.push(chunk)
    })
    req.on('error', (error) => settle(() => reject(error)))
    req.on('aborted', () => settle(() => reject(new ApiError(400, 'Request aborted'))))
    req.on('end', () =>
      settle(() => {
        try {
          resolve(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(new ApiError(400, 'Body must be valid JSON'))
        }
      }),
    )
  })
}
