import type { LogFn } from '../../lib/logger.ts'
import type { RunService } from '../../services/run-service.ts'
import { ApiError } from '../errors.ts'
import type { Route } from '../router.ts'
import type { RouteDeps } from './index.ts'

interface StartRunBody {
  readonly task: string
  readonly wait: boolean
  readonly model?: unknown
}

/** Only `task`, `wait` and `model` are read; every other field (tools, permissions) is ignored. The service checks `model` against the catalog. */
function parseStartRunBody(body: unknown): StartRunBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'Body must be a JSON object')
  }
  const { task, wait, model } = body as { task?: unknown; wait?: unknown; model?: unknown }

  if (typeof task !== 'string' || task.trim() === '') {
    throw new ApiError(400, '"task" must be a non-empty string')
  }
  if (wait !== undefined && typeof wait !== 'boolean') {
    throw new ApiError(400, '"wait" must be a boolean')
  }
  return { task, wait: wait === true, ...(model !== undefined && { model }) }
}

/** Cancel on behalf of a vanished client; a run that already finished is fine. */
function cancelQuietly(service: RunService, id: string, log: LogFn): void {
  try {
    service.cancel(id)
  } catch (error) {
    if (error instanceof ApiError) return // already finished
    log('error', 'cancel on disconnect failed', {
      runId: id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/** Routes for listing agents and starting runs. */
export function agentRoutes({ service, registry, log }: RouteDeps): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/agents$/,
      handler: () => ({
        status: 200,
        data: registry.list().map(({ name, description }) => ({ name, description })),
      }),
    },
    {
      method: 'POST',
      pattern: /^\/agents\/(?<name>[\w-]+)\/runs$/,
      handler: async ({ req, res, params, readBody }) => {
        const { task, wait, model } = parseStartRunBody(await readBody())
        const run = service.start(params.name, task, { model })
        if (!wait) return { status: 202, data: run }

        // Abandoned synchronous requests must not keep spending API budget.
        const onClose = () => cancelQuietly(service, run.id, log)
        res.once('close', onClose)
        if (req.socket.destroyed) onClose() // closed before the listener was attached
        const finished = await service.wait(run.id)
        res.off('close', onClose)
        return { status: 200, data: finished }
      },
    },
  ]
}
