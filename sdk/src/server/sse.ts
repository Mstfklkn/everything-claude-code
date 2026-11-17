import type { ServerResponse } from 'node:http'

import type { RunEvent } from '../repositories/run-repo.ts'

export interface SseStream {
  send(event: RunEvent): void
  close(): void
}

/** Starts a Server-Sent Events response. */
export function openSse(res: ServerResponse): SseStream {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-content-type-options': 'nosniff',
  })
  let closed = false

  return {
    send(event) {
      if (closed) return
      res.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`)
    },
    close() {
      if (closed) return
      closed = true
      res.end()
    },
  }
}
