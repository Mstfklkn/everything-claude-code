import type { ConnectorService } from '../../connectors/service.ts'
import { ApiError } from '../errors.ts'
import type { Route } from '../router.ts'

/** Routes for listing connectors and calling one. Switching them on or off is the panel's job, not the API's. */
export function connectorRoutes(connectors: Pick<ConnectorService, 'list' | 'call'>): readonly Route[] {
  return [
    { method: 'GET', pattern: /^\/connectors$/, handler: () => ({ status: 200, data: connectors.list() }) },
    {
      method: 'POST',
      pattern: /^\/connectors\/(?<name>[a-z][a-z0-9-]{0,39})\/call$/,
      handler: async ({ req, res, params, readBody }) => {
        const body = await readBody()
        if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'Body must be a JSON object')
        // The caller left while its body was read: a paid call must not start for nobody.
        if (res.destroyed || req.socket.destroyed) throw new ApiError(499, 'Client closed the request')
        // A caller that goes away must not keep a paid request running.
        const controller = new AbortController()
        const onClose = (): void => controller.abort()
        res.once('close', onClose)
        try {
          return { status: 200, data: await connectors.call(params.name, (body as { input?: unknown }).input, controller.signal) }
        } finally {
          res.off('close', onClose)
        }
      },
    },
  ]
}
