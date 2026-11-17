import { lineDiff } from '../../generator/diff.ts'
import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import type { TicketStore } from '../terminal/tickets.ts'
import { etagOf, isObject, readManaged, writeManaged, type Built } from './file-io.ts'
import { HOOK_EVENTS, availableScripts, buildHooks, hookRows } from './hooks.ts'
import { MCP_COMMANDS, buildMcp, mcpRows } from './mcp-catalog.ts'
import type { ProjectPaths } from './paths.ts'

export interface ConfigRouteDeps {
  readonly paths: ProjectPaths
  readonly guard: Guard
  readonly tickets: TicketStore
  /** Hooks and the MCP catalog may be changed (--allow-config-edit). */
  readonly editable: boolean
}

interface Target {
  readonly name: 'hooks' | 'mcp'
  readonly file: string
  readonly field: string
  readonly snapshot: (text: string) => Record<string, unknown>
  readonly build: (text: string, request: unknown) => Built
}

/** The two files that can run or start programs. Reading is free; saving needs the startup flag, the administrator key, a ticket and a confirmation. */
export function configRoutes({ paths, guard, tickets, editable }: ConfigRouteDeps): readonly Route[] {
  const targets: Target[] = [
    {
      name: 'hooks',
      file: paths.hooksFile,
      field: 'hooks',
      snapshot: (text) => ({ hooks: hookRows(text), events: HOOK_EVENTS, scripts: availableScripts(paths) }),
      build: (text, request) => buildHooks(text, request, availableScripts(paths)),
    },
    {
      name: 'mcp',
      file: paths.mcpFile,
      field: 'servers',
      snapshot: (text) => ({ servers: mcpRows(text), commands: MCP_COMMANDS }),
      build: (text, request) => buildMcp(text, request),
    },
  ]

  const read = (target: Target) => {
    const text = readManaged(target.file)
    try {
      return { text, data: { etag: etagOf(text), editable, ...target.snapshot(text) } }
    } catch {
      throw new ApiError(422, `${target.name === 'hooks' ? 'hooks.json' : 'mcp-servers.json'} is not valid JSON; fix it by hand first`)
    }
  }

  /** Checks the request against the file as it is now, and builds the new text. */
  function plan(target: Target, body: unknown): { text: string; content: string } {
    if (!isObject(body) || typeof body.etag !== 'string') throw new ApiError(400, '"etag" is required')
    const text = readManaged(target.file)
    if (etagOf(text) !== body.etag) throw new ApiError(409, 'The file changed since you opened it. Reload it and apply your edit again.')
    let built: Built
    try {
      built = target.build(text, body[target.field])
    } catch {
      throw new ApiError(422, `${target.name === 'hooks' ? 'hooks.json' : 'mcp-servers.json'} is not valid JSON; fix it by hand first`)
    }
    if (!built.ok) throw new ApiError(400, built.errors.join('; '))
    return { text, content: built.content }
  }

  return targets.flatMap((target): Route[] => {
    const base = `/api/config/${target.name}`
    return [
      { method: 'GET', pattern: new RegExp(`^${base}$`), handler: () => ({ status: 200, data: read(target).data }) },
      {
        method: 'POST',
        pattern: new RegExp(`^${base}/preview$`),
        handler: async ({ readBody }) => {
          const { text, content } = plan(target, await readBody())
          return { status: 200, data: { ok: true, diff: lineDiff(text, content) } }
        },
      },
      {
        method: 'PUT',
        pattern: new RegExp(`^${base}$`),
        handler: async ({ req, readBody }) => {
          if (!editable) throw new ApiError(404, 'Yapılandırma düzenleme kapalı. Paneli --allow-config-edit (start-panel.sh --config) ile başlatın.')
          guard.admin(req)
          const body = await readBody()
          guard.confirmed(body)
          // The ticket is spent first: a rejected change needs a fresh one, so a stolen request cannot be retried.
          if (!tickets.redeem(isObject(body) ? body.ticket : undefined)) throw new ApiError(403, 'Bu değişiklik için süresi dolmuş ya da kullanılmış bir bilet. Sayfayı yenileyip yeniden deneyin.')
          const { content } = plan(target, body)
          writeManaged(target.file, content)
          return { status: 200, data: read(target).data }
        },
      },
    ]
  })
}
