import { isTerminal, summarizeRun, type RunStatus } from '../../repositories/run-repo.ts'
import type { Route } from '../router.ts'
import { openSse } from '../sse.ts'
import type { RouteDeps } from './index.ts'

/** Routes for inspecting, streaming and cancelling runs. */
export function runRoutes({ service }: RouteDeps): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/runs$/,
      handler: () => ({ status: 200, data: service.list().map(summarizeRun) }),
    },
    {
      method: 'GET',
      pattern: /^\/runs\/(?<id>[\w-]+)$/,
      handler: ({ params }) => ({ status: 200, data: service.get(params.id) }),
    },
    {
      method: 'DELETE',
      pattern: /^\/runs\/(?<id>[\w-]+)$/,
      handler: ({ params }) => ({ status: 200, data: service.cancel(params.id) }),
    },
    {
      method: 'GET',
      pattern: /^\/runs\/(?<id>[\w-]+)\/events$/,
      handler: ({ res, params }) => {
        service.get(params.id) // 404 before any SSE headers are sent

        const sse = openSse(res)
        let unsubscribe = () => {}
        const stop = () => {
          unsubscribe()
          sse.close()
        }

        unsubscribe = service.subscribe(params.id, (event) => {
          sse.send(event)
          if (event.type === 'status' && isTerminal(event.data.status as RunStatus)) stop()
        })
        res.on('close', stop)
        return 'handled'
      },
    },
  ]
}
