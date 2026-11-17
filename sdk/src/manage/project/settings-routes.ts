import { readSecurityDoc } from './security-doc.ts'
import { DEFAULT_PROJECT_SETTINGS, PROJECT_SETTING_LIMITS, inspectProjectSettings, updateProjectSettings, type ProjectSettingsChange } from '../../config/project-settings.ts'
import { DENIED_TOOLS, SUBAGENT_MAX_TURNS, SUBAGENT_TOOLS } from '../../lib/run-agent.ts'
import { READ_ONLY_TOOLS } from '../../registry/agents.ts'
import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import type { TicketStore } from '../terminal/tickets.ts'
import type { ProjectPaths } from './paths.ts'

export interface ProjectSettingsDeps {
  readonly paths: ProjectPaths
  readonly guard: Guard
  readonly tickets: TicketStore
}

/** Which process must restart before a group of settings takes effect. */
const RESTARTS = { runs: ['api'], orchestrator: ['api'], generator: ['panel'] } as const

/** The project's tunable limits. Reading is open to the panel; changing needs the administrator key, a ticket and a confirmation. */
export function projectSettingsRoutes({ paths, guard, tickets }: ProjectSettingsDeps): readonly Route[] {
  const snapshot = () => ({ ...inspectProjectSettings(paths.settingsFile), defaults: DEFAULT_PROJECT_SETTINGS, limits: PROJECT_SETTING_LIMITS, restarts: RESTARTS })
  return [
    { method: 'GET', pattern: /^\/api\/project-settings$/, handler: () => ({ status: 200, data: snapshot() }) },
    {
      // What the sandbox enforces whatever the settings say. Shown on the security page; nothing here can be changed.
      method: 'GET',
      pattern: /^\/api\/project\/security$/,
      handler: () => ({ status: 200, data: { runTools: READ_ONLY_TOOLS, deniedTools: DENIED_TOOLS, subagentTools: SUBAGENT_TOOLS, subagentMaxTurns: SUBAGENT_MAX_TURNS, limits: PROJECT_SETTING_LIMITS } }),
    },
    { method: 'GET', pattern: /^\/api\/project\/security-doc$/, handler: () => ({ status: 200, data: readSecurityDoc(paths.root) }) },
    {
      method: 'PUT',
      pattern: /^\/api\/project-settings$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = (await readBody()) as { ticket?: unknown; changes?: unknown }
        guard.confirmed(body)
        // The ticket is spent first: a rejected change needs a fresh one, so a stolen request cannot be retried.
        if (!tickets.redeem(body.ticket)) throw new ApiError(403, 'Ayar değişikliği için süresi dolmuş ya da kullanılmış bir bilet. Sayfayı yenileyip yeniden deneyin.')
        if (typeof body.changes !== 'object' || body.changes === null || Array.isArray(body.changes)) throw new ApiError(400, '"changes" must be an object')
        const result = updateProjectSettings(paths.settingsFile, body.changes as ProjectSettingsChange)
        if (!result.ok) throw new ApiError(400, result.errors.join('; '))
        return { status: 200, data: snapshot() }
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/project-settings\/ticket$/,
      handler: ({ req }) => (guard.admin(req), { status: 200, data: { ticket: tickets.issue(), expiresInSeconds: 60 } }),
    },
  ]
}
