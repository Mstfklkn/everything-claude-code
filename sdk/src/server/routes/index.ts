import type { LogFn } from '../../lib/logger.ts'
import type { AgentRegistry } from '../../registry/agents.ts'
import type { ConnectorService } from '../../connectors/service.ts'
import type { ModelCatalog } from '../../config/model-catalog.ts'
import type { RunService } from '../../services/run-service.ts'
import type { Route } from '../router.ts'
import type { BatchService } from '../../services/batch-service.ts'
import { agentRoutes } from './agents.ts'
import { batchRoutes } from './batches.ts'
import { connectorRoutes } from './connectors.ts'
import { runRoutes } from './runs.ts'

export interface RouteDeps {
  readonly service: RunService
  readonly registry: AgentRegistry
  readonly log: LogFn
  /** Enables the /batches routes. */
  readonly batches?: BatchService
  /** Enables GET /models (the catalog a run may pick from). */
  readonly models?: Pick<ModelCatalog, 'list'>
  /** Enables the /connectors routes. */
  readonly connectors?: Pick<ConnectorService, 'list' | 'call'>
}

const healthRoute: Route = {
  method: 'GET',
  pattern: /^\/health$/,
  public: true,
  handler: () => ({ status: 200, data: { status: 'ok' } }),
}

/** All HTTP routes of the agent API. */
export function createRoutes(deps: RouteDeps): readonly Route[] {
  const models = deps.models
  const modelsRoute: readonly Route[] = models ? [{ method: 'GET', pattern: /^\/models$/, handler: () => ({ status: 200, data: models.list() }) }] : []
  return [healthRoute, ...modelsRoute, ...agentRoutes(deps), ...runRoutes(deps), ...(deps.batches ? batchRoutes(deps.batches, deps.log) : []), ...(deps.connectors ? connectorRoutes(deps.connectors) : [])]
}
