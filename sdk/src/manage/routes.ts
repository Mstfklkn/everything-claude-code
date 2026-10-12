import type { AgentClient, BatchClient } from '../client/client.ts'
import { KNOWN_TOOLS, MODELS, COLORS, RISKY_TOOLS } from '../generator/spec.ts'
import type { KindName } from '../generator/kinds.ts'
import type { AgentRegistry } from '../registry/agents.ts'
import { UNAVAILABLE_BUILTINS } from '../registry/builtin-agents.ts'
import { ApiError } from '../server/errors.ts'
import type { Route } from '../server/router.ts'
import { requireClient, viaClient } from './client-errors.ts'
import { graphRoutes } from './graph.ts'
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
  readonly aiEnabled?: boolean
  readonly aiMaxCostUsd?: number
  readonly configEditEnabled?: boolean
  readonly teamsEnabled?: boolean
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

const MAX_BATCH_AGENTS = 8
const MAX_TALKING_AGENTS = 5

const canBatch = (client: AgentClient): client is AgentClient & BatchClient => 'startBatch' in client

function batchClient(client: ManageDeps['client']): AgentClient & BatchClient {
  const api = requireClient(client)
  if (!canBatch(api)) throw new ApiError(404, 'Toplu çalıştırma bu bağlantıda yok')
  return api
}

function batchRoutes({ registry, client }: ManageDeps): readonly Route[] {
  return [
    {
      method: 'POST',
      pattern: /^\/api\/batches$/,
      handler: async ({ readBody }) => {
        const api = batchClient(client)
        const raw = await readBody()
        const body = (typeof raw === 'object' && raw !== null ? raw : {}) as { agents?: unknown; task?: unknown; talk?: unknown; write?: unknown; merge?: unknown }
        const agents = Array.isArray(body.agents) ? body.agents : []
        if (agents.length < 2 || agents.length > MAX_BATCH_AGENTS || agents.some((a) => typeof a !== 'string') || new Set(agents).size !== agents.length) {
          throw new ApiError(400, `"agents" must list 2 to ${MAX_BATCH_AGENTS} different agents`)
        }
        if (agents.some((name) => !registry.get(name as string))) throw new ApiError(404, 'Unknown agent')
        const task = typeof body.task === 'string' ? body.task.trim() : ''
        if (task === '' || task.length > MAX_TASK_LENGTH) throw new ApiError(400, `"task" must be 1 to ${MAX_TASK_LENGTH} characters`)
        for (const flag of [body.talk, body.write]) if (flag !== undefined && typeof flag !== 'boolean') throw new ApiError(400, '"talk" and "write" must be true or false')
        if (body.write === true && body.talk !== true) throw new ApiError(400, '"write" needs "talk"')
        if (body.talk === true && agents.length > MAX_TALKING_AGENTS) throw new ApiError(400, `Agents that talk to each other: at most ${MAX_TALKING_AGENTS}`)
        if (body.merge !== undefined && (typeof body.merge !== 'string' || body.merge === '')) throw new ApiError(400, '"merge" must be the name of an agent')
        if (typeof body.merge === 'string' && !registry.get(body.merge)) throw new ApiError(404, 'Unknown agent')
        const options = { ...(body.talk === true && { talk: true }), ...(body.write === true && { write: true }), ...(typeof body.merge === 'string' && { merge: body.merge }) }
        return { status: 202, data: await viaClient(() => api.startBatch(agents as string[], task, options)) }
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/batches\/(?<id>[\w-]+)$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => batchClient(client).getBatch(params.id)) }),
    },
    {
      method: 'GET',
      pattern: /^\/api\/batches\/(?<id>[\w-]+)\/board$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => batchClient(client).getBatchBoard(params.id)) }),
    },
    {
      method: 'GET',
      pattern: /^\/api\/batches\/(?<id>[\w-]+)\/changes$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => batchClient(client).getBatchChanges(params.id)) }),
    },
    {
      method: 'DELETE',
      pattern: /^\/api\/batches\/(?<id>[\w-]+)$/,
      handler: async ({ params }) => ({ status: 200, data: await viaClient(() => batchClient(client).cancelBatch(params.id)) }),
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
          agents: deps.registry.list().map(({ name, description, group, note, orchestrates }) => ({ name, description, group: group ?? 'repo', note, orchestrates })),
          unavailableAgents: UNAVAILABLE_BUILTINS,
          runsEnabled: deps.client !== undefined,
          batchesEnabled: deps.client !== undefined && canBatch(deps.client),
          shellEnabled: deps.shellEnabled === true,
          adminEnabled: deps.adminEnabled === true,
          installEnabled: deps.installEnabled === true,
          aiEnabled: deps.aiEnabled === true,
          aiMaxCostUsd: deps.aiMaxCostUsd ?? 1,
          configEditEnabled: deps.configEditEnabled === true,
          teamsEnabled: deps.teamsEnabled === true,
        },
      }),
    },
    ...itemRoutes(deps),
    ...graphRoutes(deps.store),
    ...runRoutes(deps),
    ...batchRoutes(deps),
  ]
}
