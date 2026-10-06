import { ClientError, type AgentClient } from '../client/client.ts'
import { formatEvent } from '../client/format.ts'
import type { Route } from '../server/router.ts'
import { openSse, type SseStream } from '../server/sse.ts'
import { requireClient, viaClient } from './client-errors.ts'

async function pump(client: AgentClient, id: string, signal: AbortSignal, sse: SseStream): Promise<void> {
  try {
    for await (const event of client.streamEvents(id, signal)) {
      const status = event.type === 'status' ? { status: event.data.status } : {}
      sse.send({ seq: event.seq, type: event.type, data: { line: formatEvent(event), ...status } })
    }
  } catch (error) {
    if (!signal.aborted) {
      const reason = error instanceof ClientError ? error.message : 'The event stream failed'
      sse.send({ seq: 0, type: 'message', data: { line: `[error] ${reason}` } })
    }
  } finally {
    sse.close()
  }
}

/**
 * Streams a run's events to the browser as ready-made terminal lines (the same
 * text `npm run sdk:client` prints). Closing the browser connection stops the
 * upstream stream; the run itself keeps going until it is cancelled.
 */
export function runStreamRoute(client: AgentClient | undefined): Route {
  return {
    method: 'GET',
    pattern: /^\/api\/runs\/(?<id>[\w-]+)\/events$/,
    handler: async ({ res, params }) => {
      const api = requireClient(client)
      await viaClient(() => api.getRun(params.id)) // 404 or 502 before any stream headers go out

      const sse = openSse(res)
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      void pump(api, params.id, abort.signal, sse)
      return 'handled' as const
    },
  }
}
