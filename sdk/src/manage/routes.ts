import type { AgentClient } from '../client/client.ts'
import { KNOWN_TOOLS, MODELS, COLORS, RISKY_TOOLS } from '../generator/spec.ts'
import type { KindName } from '../generator/kinds.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import { UNAVAILABLE_BUILTINS } from '../registry/builtin-agents.ts'
import { ApiError } from '../server/errors.ts'
import type { Route } from '../server/router.ts'
import { requireClient, viaClient } from './client-errors.ts'
import { EDITABLE } from './item-schema.ts'
import type { ItemStore } from './items.ts'
import { runStreamRoute } from './run-stream.ts'

export interface ManageDeps {
  readonly store: ItemStore
  readonly registry: AgentRegistry
  readonly client?: AgentClient
  readonly shellEnabled?: boolean
  readonly adminEnabled?: boolean
  readonly installEnabled?: boolean
}

const MAX_TASK_LENGTH = 10_000
const KIND = '(?<kind>[a-z]+)'
const NAME = '(?<name>[a-z0-9-]+)'

function itemRoutes({ store }: ManageDeps): readonly Route[] {
  return [
    { method: 'GET', pattern: /^\/api\/items$/, handler: () => ({ status: 200, data: store.list() }) },
    {
      method: 'GET',
      pattern: new RegExp(`^/api/items/${KIND}/${NAME}$`),
      handler: async ({ params }) => ({ status: 200, data: await store.get(params.kind as KindName, params.name) }),
    },
    {
      method: 'GET',
      pattern: new RegExp(`^/api/items/${KIND}/${NAME}/diff$`),
      handler: async ({ params }) => ({ status: 200, data: { diff: await store.diff(params.kind as KindName, params.name) } }),
    },
    {
      method: 'PUT',
      pattern: new RegExp(`^/api/items/${KIND}/${NAME}$`),
      handler: async ({ params, readBody }) => ({ status: 200, data: await store.save(params.kind as KindName, params.name, await readBody()) }),
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/items/${KIND}$`),
      handler: async ({ params, readBody }) => ({ status: 201, data: await store.create(params.kind as KindName, await readBody()) }),
    },
  ]
}

function runRoutes({ registry, client }: ManageDeps): readonly Route[] {
  return [
    {
      method: 'POST',
      pattern: /^\/api\/runs$/,
      handler: async ({ readBody }) => {
        const api = requireClient(client)
        const body = (await readBody()) as { agent?: unknown; task?: unknown }
        if (typeof body.agent !== 'string' || !registry.get(body.agent)) throw new ApiError(404, 'Unknown agent')
        const task = typeof body.task === 'string' ? body.task.trim() : ''
        if (task === '' || task.length > MAX_TASK_LENGTH) throw new ApiError(400, `"task" must be 1 to ${MAX_TASK_LENGTH} characters`)
        return { status: 202, data: await viaClient(() => api.startRun(body.agent as string, task)) }
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/runs$/,
      handler: async () => ({ status: 200, data: await viaClient(() => requireClient(client).listRuns()) }),
    },
    runStreamRoute(client),
    {
      method: 'GET',
      pattern: /^\/api\/runs\/(?<id>[\w-]+)$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => requireClient(client).getRun(params.id)) }),
    },
    {
      method: 'DELETE',
      pattern: /^\/api\/runs\/(?<id>[\w-]+)$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => requireClient(client).cancelRun(params.id)) }),
    },
  ]
}

/** All authenticated routes of the management panel. */
export function createManageRoutes(deps: ManageDeps): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/meta$/,
      handler: () => ({
        status: 200,
        data: {
          tools: KNOWN_TOOLS,
          riskyTools: RISKY_TOOLS,
          models: MODELS,
          colors: COLORS,
          schema: EDITABLE,
          agents: deps.registry.list().map(({ name, description, group, note }) => ({ name, description, group: group ?? 'repo', note })),
          unavailableAgents: UNAVAILABLE_BUILTINS,
          runsEnabled: deps.client !== undefined,
          shellEnabled: deps.shellEnabled === true,
          adminEnabled: deps.adminEnabled === true,
          installEnabled: deps.installEnabled === true,
        },
      }),
    },
    ...itemRoutes(deps),
    ...runRoutes(deps),
  ]
}
