import type { Route } from '../../server/router.ts'
import { createGuard } from '../admin/guard.ts'
import type { AdminDeps } from '../admin/routes.ts'
import type { ProjectPaths } from './paths.ts'
import { projectSettingsRoutes } from './settings-routes.ts'

export interface ProjectRouteDeps {
  readonly paths: ProjectPaths
  readonly admin: AdminDeps
  /** Hooks and the MCP catalog may be edited. */
  readonly configEdit: boolean
}

/** Everything the "Ayarlar" menu shows beyond .env: limits, rules, contexts, hooks, MCP catalog. */
export function projectRoutes({ paths, admin }: ProjectRouteDeps): readonly Route[] {
  const guard = createGuard(admin.key)
  return [...projectSettingsRoutes({ paths, guard, tickets: admin.tickets })]
}
