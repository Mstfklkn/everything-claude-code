import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import type { TeamsService } from './service.ts'

const NAME = '(?<name>[a-z0-9-]+)'
const ID = '(?<id>[0-9a-f-]+)'

const ok = (data: unknown, status = 200) => ({ status, data })

function bodyOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

/**
 * Teams: reading is open to the page; planning, running and cancelling need --allow-teams, the administrator
 * key and a confirmation, because they spend model usage.
 */
export function teamRoutes(teams: TeamsService, guard: Guard | undefined): readonly Route[] {
  const requireGuard = (): Guard => {
    if (!guard) throw new ApiError(404, 'Takım işlemleri yönetici anahtarı olmadan kullanılamaz')
    return guard
  }
  return [
    { method: 'GET', pattern: /^\/api\/teams$/, handler: () => ok({ teams: teams.listTeams(), writable: teams.writable, maxCostUsd: teams.maxCostUsd }) },
    {
      method: 'GET',
      pattern: new RegExp(`^/api/teams/${NAME}$`),
      handler: ({ params }) => {
        const team = teams.getTeam(params.name)
        if (!team) throw new ApiError(404, 'Takım bulunamadı')
        return ok(team)
      },
    },
    // Agent and command output needs the administrator key, like the service logs and job output do.
    { method: 'GET', pattern: /^\/api\/team-runs$/, handler: ({ req }) => (requireGuard().adminRead(req), ok(teams.listRuns())) },
    { method: 'GET', pattern: /^\/api\/team-activity$/, handler: ({ req }) => (requireGuard().adminRead(req), ok(teams.activity())) },
    {
      method: 'GET',
      pattern: new RegExp(`^/api/team-runs/${ID}$`),
      handler: ({ req, params }) => {
        requireGuard().adminRead(req)
        const found = teams.getRun(params.id)
        if (!found) throw new ApiError(404, 'Takım koşusu bulunamadı')
        return ok(found)
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/teams/${NAME}/plan$`),
      handler: async ({ req, params, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        const body = bodyOf(await readBody())
        g.confirmed(body)
        return ok(teams.plan(params.name, body.goal), 202)
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/team-runs/${ID}/run$`),
      handler: async ({ req, params, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        g.confirmed(bodyOf(await readBody()))
        return ok(teams.execute(params.id), 202)
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/team-activity\/cancel$/,
      handler: async ({ req, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        g.confirmed(bodyOf(await readBody()))
        return ok(teams.cancel())
      },
    },
  ]
}
