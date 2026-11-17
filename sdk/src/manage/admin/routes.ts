import { MCP_TOOLS } from '../../mcp/tool-catalog.ts'
import type { AgentClient } from '../../client/client.ts'
import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { JobRunner } from '../deps/jobs.ts'
import type { DepsService } from '../deps/npm-info.ts'
import type { ItemStore } from '../items.ts'
import type { ApiService } from '../services/api-service.ts'
import type { McpRegistration } from '../services/mcp-registration.ts'
import type { RepoStatusService } from '../services/repo-status.ts'
import type { SettingsStore } from '../settings/store.ts'
import type { TicketStore } from '../terminal/tickets.ts'
import { extensionRoutes, type ExtensionDeps } from './extension-routes.ts'
import { createGuard } from './guard.ts'
import { computeAlerts } from './overview.ts'

export interface AdminDeps extends ExtensionDeps {
  /** The administrator key: needed to read or change settings, control processes and install packages. */
  readonly key: string
  readonly settings: SettingsStore
  /** Short-lived single-use tickets that must accompany every settings write. */
  readonly tickets: TicketStore
  readonly api: ApiService
  readonly mcp: McpRegistration
  readonly repo: RepoStatusService
  readonly deps: DepsService
  readonly jobs: JobRunner
  /** Started with --allow-install: the panel may update packages. */
  readonly installEnabled: boolean
  readonly log: LogFn
}

const STEP_UP_SECONDS = 60

interface Context {
  readonly admin: AdminDeps
  readonly store: ItemStore
  readonly client?: AgentClient
}

const ok = (data: unknown, status = 200) => ({ status, data })

function settingsRoutes({ admin }: Context, guard: ReturnType<typeof createGuard>): readonly Route[] {
  return [
    { method: 'GET', pattern: /^\/api\/settings$/, handler: async ({ req }) => (guard.admin(req), ok(await admin.settings.read())) },
    {
      method: 'POST',
      pattern: /^\/api\/settings\/ticket$/,
      handler: ({ req }) => (guard.admin(req), ok({ ticket: admin.tickets.issue(), expiresInSeconds: STEP_UP_SECONDS })),
    },
    {
      method: 'PUT',
      pattern: /^\/api\/settings$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        const body = (await readBody()) as { ticket?: unknown; changes?: unknown }
        guard.confirmed(body)
        // The ticket is spent first: a rejected edit needs a fresh one, so a stolen request cannot be retried.
        if (!admin.tickets.redeem(body.ticket)) throw new ApiError(403, 'Ayar değişikliği için süresi dolmuş ya da kullanılmış bir bilet. Sayfayı yenileyip yeniden deneyin.')
        return ok(await admin.settings.write(body.changes))
      },
    },
  ]
}

function serviceRoutes({ admin }: Context, guard: ReturnType<typeof createGuard>): readonly Route[] {
  const action = (name: 'start' | 'stop' | 'restart', needsConfirm: boolean): Route => ({
    method: 'POST',
    pattern: new RegExp(`^/api/service/api/${name}$`),
    handler: async ({ req, readBody }) => {
      guard.admin(req)
      if (needsConfirm) guard.confirmed(await readBody())
      admin.log('info', 'agent api action', { action: name })
      return ok(await admin.api[name]())
    },
  })
  return [
    { method: 'GET', pattern: /^\/api\/service\/api$/, handler: async () => ok(await admin.api.status()) },
    { method: 'GET', pattern: /^\/api\/service\/api\/logs$/, handler: ({ req }) => (guard.admin(req), ok({ lines: admin.api.logs() })) },
    action('start', false),
    action('stop', true),
    action('restart', true),
    { method: 'GET', pattern: /^\/api\/mcp$/, handler: async () => ok(await admin.mcp.status()) },
    { method: 'GET', pattern: /^\/api\/mcp\/tools$/, handler: () => ok({ tools: MCP_TOOLS }) },
    ...(['register', 'remove'] as const).map((name): Route => ({
      method: 'POST',
      pattern: new RegExp(`^/api/mcp/${name}$`),
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        guard.confirmed(await readBody())
        admin.log('info', 'mcp registration action', { action: name })
        return ok(await admin.mcp[name]())
      },
    })),
  ]
}

function depsRoutes({ admin }: Context, guard: ReturnType<typeof createGuard>): readonly Route[] {
  const requireInstall = (): void => {
    if (!admin.installEnabled) throw new ApiError(404, 'Paket güncelleme kapalı. Paneli --allow-install ile başlatın.')
  }
  return [
    { method: 'GET', pattern: /^\/api\/deps$/, handler: () => ok({ deps: admin.deps.list(), lastCheck: admin.deps.lastCheck(), installEnabled: admin.installEnabled }) },
    { method: 'POST', pattern: /^\/api\/deps\/check$/, handler: async () => ok(await admin.deps.check()) },
    {
      method: 'POST',
      pattern: /^\/api\/deps\/update$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        requireInstall()
        const body = (await readBody()) as { name?: unknown }
        guard.confirmed(body)
        if (typeof body.name !== 'string' || !admin.deps.isDeclared(body.name)) throw new ApiError(400, 'Yalnızca package.json içinde tanımlı paketler güncellenebilir.')
        admin.log('info', 'package update requested', { name: body.name })
        const label = `npm update ${body.name}`
        return ok(admin.jobs.start(label, [{ label, file: 'npm', args: ['update', body.name, '--ignore-scripts', '--no-audit', '--no-fund'] }]), 202)
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/deps\/verify$/,
      handler: async ({ req, readBody }) => {
        guard.admin(req)
        requireInstall()
        guard.confirmed(await readBody())
        return ok(
          admin.jobs.start('Tip denetimi ve testler', [
            { label: 'npm run sdk:typecheck', file: 'npm', args: ['run', 'sdk:typecheck'] },
            { label: 'npm run sdk:test', file: 'npm', args: ['run', 'sdk:test'] },
          ]),
          202,
        )
      },
    },
    // Job output is raw npm output; it needs the administrator key like the service logs do.
    { method: 'GET', pattern: /^\/api\/jobs$/, handler: ({ req }) => (guard.adminRead(req), ok(admin.jobs.list())) },
    {
      method: 'GET',
      pattern: /^\/api\/jobs\/(?<id>[\w-]+)$/,
      handler: ({ req, params }) => {
        guard.adminRead(req)
        const job = admin.jobs.get(params.id)
        if (!job) throw new ApiError(404, 'İşlem bulunamadı.')
        return ok(job)
      },
    },
  ]
}

function overviewRoutes({ admin, store, client }: Context): readonly Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/overview$/,
      handler: async () => {
        const [settings, api, repo, plugin] = await Promise.all([admin.settings.read(), admin.api.status(), admin.repo.repo(), admin.repo.plugin()])
        const items = store.list()
        const count = (kind: string) => items.filter((item) => item.kind === kind).length
        return ok({
          counts: { agent: count('agent'), skill: count('skill'), command: count('command') },
          api,
          repo,
          plugin,
          check: admin.deps.lastCheck(),
          runsEnabled: client !== undefined,
          alerts: computeAlerts({ settings, api, plugin, repo }),
        })
      },
    },
    { method: 'GET', pattern: /^\/api\/repo$/, handler: async () => ok({ repo: await admin.repo.repo(), plugin: await admin.repo.plugin() }) },
  ]
}

/** The routes of the management console beyond item editing. Every state change needs the administrator key. */
export function createAdminRoutes(admin: AdminDeps, store: ItemStore, client: AgentClient | undefined): readonly Route[] {
  const context: Context = { admin, store, client }
  const guard = createGuard(admin.key)
  return [...overviewRoutes(context), ...settingsRoutes(context, guard), ...serviceRoutes(context, guard), ...depsRoutes(context, guard), ...extensionRoutes(admin, client, guard)]
}
