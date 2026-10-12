import type { LogFn } from '../../lib/logger.ts'
import type { BatchOptions, BatchService } from '../../services/batch-service.ts'
import { ApiError } from '../errors.ts'
import type { Route } from '../router.ts'
import { openSse } from '../sse.ts'

interface StartBatchBody {
  readonly items: unknown
  readonly wait: boolean
  readonly options: BatchOptions
}

/**
 * Only `items` (or `agents` plus one shared `task`), `model`, `goal`, `talk`, `write`, `merge` and `wait` are read. Tools,
 * budgets and permissions in the body, or inside an item, are ignored.
 */
function parseStartBody(body: unknown): StartBatchBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'Body must be a JSON object')
  const { items, agents, task, wait, model, goal, talk, write, merge } = body as { items?: unknown; agents?: unknown; task?: unknown; wait?: unknown; model?: unknown; goal?: unknown; talk?: unknown; write?: unknown; merge?: unknown }
  const options: BatchOptions = { ...(goal !== undefined && { goal }), ...(talk !== undefined && { talk }), ...(write !== undefined && { write }), ...(merge !== undefined && { merge }) }
  if (wait !== undefined && typeof wait !== 'boolean') throw new ApiError(400, '"wait" must be a boolean')

  if (items !== undefined) {
    const list = Array.isArray(items) ? items.map((item) => (typeof item === 'object' && item !== null ? { agent: (item as { agent?: unknown }).agent, task: (item as { task?: unknown }).task, model: (item as { model?: unknown }).model } : item)) : items
    return { items: list, wait: wait === true, options }
  }
  if (!Array.isArray(agents)) throw new ApiError(400, 'Send "items", or "agents" together with "task"')
  return { items: agents.map((agent) => ({ agent, task, model })), wait: wait === true, options }
}

/** Routes for starting several runs at once and following them together. */
export function batchRoutes(batches: BatchService, log: LogFn): readonly Route[] {
  const cancelQuietly = (id: string): void => {
    try {
      batches.cancel(id)
    } catch (error) {
      log('error', 'batch cancel on disconnect failed', { batchId: id, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return [
    {
      method: 'POST',
      pattern: /^\/batches$/,
      handler: async ({ req, res, readBody }) => {
        const { items, wait, options } = parseStartBody(await readBody())
        const batch = batches.start(items, options)
        if (!wait) return { status: 202, data: batch }

        // Abandoned synchronous requests must not keep spending usage.
        const onClose = () => cancelQuietly(batch.id)
        res.once('close', onClose)
        if (req.socket.destroyed) onClose()
        const finished = await batches.wait(batch.id)
        res.off('close', onClose)
        return { status: 200, data: finished }
      },
    },
    { method: 'GET', pattern: /^\/batches$/, handler: () => ({ status: 200, data: batches.list() }) },
    { method: 'GET', pattern: /^\/batches\/(?<id>[\w-]+)$/, handler: ({ params }) => ({ status: 200, data: batches.get(params.id) }) },
    { method: 'DELETE', pattern: /^\/batches\/(?<id>[\w-]+)$/, handler: ({ params }) => ({ status: 200, data: batches.cancel(params.id) }) },
    { method: 'GET', pattern: /^\/batches\/(?<id>[\w-]+)\/changes$/, handler: ({ params }) => ({ status: 200, data: batches.changes(params.id) }) },
    { method: 'GET', pattern: /^\/batches\/(?<id>[\w-]+)\/board$/, handler: ({ params }) => ({ status: 200, data: batches.board(params.id) }) },
    {
      method: 'GET',
      pattern: /^\/batches\/(?<id>[\w-]+)\/events$/,
      handler: ({ res, params }) => {
        batches.get(params.id) // 404 before any SSE headers are sent
        const sse = openSse(res)
        let unsubscribe = () => {}
        const stop = () => {
          unsubscribe()
          sse.close()
        }
        unsubscribe = batches.subscribe(params.id, (event) => {
          sse.send(event)
          if (event.data.batch === true) stop()
        })
        res.on('close', stop)
        return 'handled'
      },
    },
  ]
}
