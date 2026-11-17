import type { AgentClient, ConnectorSummary } from '../../client/client.ts'
import type { ModelCatalog } from '../../config/model-catalog.ts'
import type { ModelSync } from '../../connectors/models-sync.ts'
import type { ConnectorService } from '../../connectors/service.ts'
import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from './guard.ts'

const ok = (data: unknown, status = 200) => ({ status, data })

export interface ExtensionDeps {
  readonly models?: ModelCatalog
  readonly connectors?: ConnectorService
  /** Present only with --allow-models-sync. */
  readonly modelSync?: ModelSync
}

function bodyOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

/** What the running agent API knows about its connectors (key loaded, calls so far), or nothing when it cannot be asked. */
async function running(client: AgentClient | undefined): Promise<ReadonlyMap<string, ConnectorSummary & { readonly usage?: { readonly lastMinute: number; readonly lastDay: number } }> | undefined> {
  if (!client || !('listConnectors' in client)) return undefined
  try {
    const list = await (client as AgentClient & { listConnectors(): Promise<readonly (ConnectorSummary & { usage?: { lastMinute: number; lastDay: number } })[]> }).listConnectors()
    return new Map(list.map((entry) => [entry.name, entry]))
  } catch {
    return undefined
  }
}

/** The model catalog and the connectors: reading is open to every signed-in account, every change needs the superuser and a confirmation. */
export function extensionRoutes(deps: ExtensionDeps, client: AgentClient | undefined, guard: Guard): readonly Route[] {
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new ApiError(404, `${what} bu panelde kullanılamıyor.`)
    return value
  }

  return [
    { method: 'GET', pattern: /^\/api\/models$/, handler: () => ok({ models: need(deps.models, 'Model kataloğu').list(), syncEnabled: deps.modelSync !== undefined }) },
    {
      method: 'POST',
      pattern: /^\/api\/models$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = bodyOf(await readBody())
        guard.confirmed(body)
        return ok(need(deps.models, 'Model kataloğu').add({ id: body.id, label: body.label, note: body.note }), 201)
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/models\/remove$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = bodyOf(await readBody())
        guard.confirmed(body)
        if (typeof body.id !== 'string') throw new ApiError(400, '"id" metin olmalı')
        need(deps.models, 'Model kataloğu').remove(body.id)
        return ok({ removed: body.id })
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/models\/sync$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        guard.confirmed(bodyOf(await readBody()))
        if (!deps.modelSync) throw new ApiError(404, 'Model eşitleme kapalı. Paneli --allow-models-sync ile başlatın.')
        return ok({ suggestions: await deps.modelSync.suggest() })
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/connectors$/,
      handler: async () => {
        const connectors = need(deps.connectors, 'Dış servisler')
        const live = await running(client)
        return ok({
          apiReachable: live !== undefined,
          problems: connectors.problems(),
          connectors: connectors.list().map(({ keySet, usage: _usage, ...info }) => ({
            ...info,
            keyInFile: keySet,
            // Unknown when the API cannot be asked; a key saved after the API started is not loaded until it restarts.
            keyLoaded: live?.get(info.name)?.keySet,
            usage: live?.get(info.name)?.usage,
          })),
        })
      },
    },
    {
      // Checks only: nothing is saved, so any signed-in account may try a definition.
      method: 'POST',
      pattern: /^\/api\/connectors\/validate$/,
      handler: async ({ readBody }) => ok(need(deps.connectors, 'Dış servisler').validate(bodyOf(await readBody()).definition)),
    },
    {
      method: 'POST',
      pattern: /^\/api\/connectors$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = bodyOf(await readBody())
        guard.confirmed(body)
        const info = need(deps.connectors, 'Dış servisler').add(body.definition)
        return ok({ name: info.name, host: info.host, keyEnv: info.keyEnv, enabled: info.enabled }, 201)
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/connectors\/remove$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = bodyOf(await readBody())
        guard.confirmed(body)
        if (typeof body.name !== 'string') throw new ApiError(400, '"name" metin olmalı')
        need(deps.connectors, 'Dış servisler').remove(body.name)
        return ok({ removed: body.name })
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/connectors\/(?<name>[a-z][a-z0-9-]{0,39})\/enabled$/,
      handler: async ({ req, params, readBody }) => {
        guard.admin(req)
        const body = bodyOf(await readBody())
        guard.confirmed(body)
        if (typeof body.enabled !== 'boolean') throw new ApiError(400, '"enabled" true ya da false olmalı')
        const info = need(deps.connectors, 'Dış servisler').setEnabled(params.name, body.enabled)
        return ok({ name: info.name, enabled: info.enabled })
      },
    },
  ]
}
