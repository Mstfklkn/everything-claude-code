import type { LogFn } from '../../lib/logger.ts'
import type { AgentRegistry } from '../../registry/agents.ts'
import type { RunService } from '../../services/run-service.ts'
import type { Route } from '../router.ts'
import { agentRoutes } from './agents.ts'
import { runRoutes } from './runs.ts'

export interface RouteDeps {
  readonly service: RunService
  readonly registry: AgentRegistry
  readonly log: LogFn
}

const healthRoute: Route = {
  method: 'GET',
  pattern: /^\/health$/,
  public: true,
  handler: () => ({ status: 200, data: { status: 'ok' } }),
}

/** All HTTP routes of the agent API. */
export function createRoutes(deps: RouteDeps): readonly Route[] {
  return [healthRoute, ...agentRoutes(deps), ...runRoutes(deps)]
}
