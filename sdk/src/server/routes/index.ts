import type { LogFn } from '../../lib/logger.ts'
import type { AgentRegistry } from '../../registry/agents.ts'
import type { RunService } from '../../services/run-service.ts'
import type { Route } from '../router.ts'
import type { BatchService } from '../../services/batch-service.ts'
import { agentRoutes } from './agents.ts'
import { batchRoutes } from './batches.ts'
import { runRoutes } from './runs.ts'

export interface RouteDeps {
  readonly service: RunService
  readonly registry: AgentRegistry
  readonly log: LogFn
  /** Enables the /batches routes. */
  readonly batches?: BatchService
}

const healthRoute: Route = {
  method: 'GET',
  pattern: /^\/health$/,
  public: true,
  handler: () => ({ status: 200, data: { status: 'ok' } }),
}

/** All HTTP routes of the agent API. */
export function createRoutes(deps: RouteDeps): readonly Route[] {
  return [healthRoute, ...agentRoutes(deps), ...runRoutes(deps), ...(deps.batches ? batchRoutes(deps.batches, deps.log) : [])]
}
