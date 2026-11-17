import type { Route } from '../../server/router.ts'
import { createGuard } from '../admin/guard.ts'
import type { AdminDeps } from '../admin/routes.ts'
import type { ProjectPaths } from './paths.ts'
import { configRoutes } from './config-routes.ts'
import { createDocStore } from './docs.ts'
import { docRoutes } from './docs-routes.ts'
import { projectSettingsRoutes } from './settings-routes.ts'
import type { GitInfo } from '../git-info.ts'

export interface ProjectRouteDeps {
  readonly paths: ProjectPaths
  readonly admin: AdminDeps
  /** Hooks and the MCP catalog may be edited. */
  readonly configEdit: boolean
  readonly git: GitInfo
}

/** Everything the "Ayarlar" menu shows beyond .env: limits, rules, contexts, hooks, MCP catalog. */
export function projectRoutes({ paths, admin, git, configEdit }: ProjectRouteDeps): readonly Route[] {
  const guard = createGuard(admin.key)
  return [...projectSettingsRoutes({ paths, guard, tickets: admin.tickets }), ...docRoutes(createDocStore(paths, git), guard), ...configRoutes({ paths, guard, tickets: admin.tickets, editable: configEdit })]
}
