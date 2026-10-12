import type { IncomingMessage } from 'node:http'

import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import { explainNode, limitedGraph, searchNodes, shortestPath, summarize } from './model.ts'
import type { GraphifyService } from './service.ts'

const ID = '(?<id>(?:out|ornek)-[a-z0-9][a-z0-9-]{0,40})'
const MAX_PARAM_CHARS = 500
const DEFAULT_LIMIT = 2000

const ok = (data: unknown, status = 200) => ({ status, data })

function bodyOf(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function query(req: IncomingMessage): URLSearchParams {
  return new URL(req.url ?? '/', 'http://localhost').searchParams
}

function param(q: URLSearchParams, name: string): string {
  const value = q.get(name) ?? ''
  if (value.length > MAX_PARAM_CHARS) throw new ApiError(400, `"${name}" çok uzun`)
  return value
}

/**
 * Graphify: reading graphs needs the panel token only. Generating one needs --allow-graphify, the administrator key
 * and a confirmation (it starts a process), and the command's output needs the administrator key like other logs.
 */
export function graphifyRoutes(graphify: GraphifyService, guard: Guard | undefined, web: { readonly available: boolean; readonly problem?: string }): readonly Route[] {
  const requireGuard = (): Guard => {
    if (!guard) throw new ApiError(404, 'Graphify işlemleri yönetici anahtarı olmadan kullanılamaz')
    return guard
  }
  const read = (suffix: string, handler: (id: string, req: IncomingMessage) => Promise<unknown>): Route => ({
    method: 'GET',
    pattern: new RegExp(`^/api/graphify/${ID}/${suffix}$`),
    handler: async ({ req, params }) => ok(await handler(params.id, req)),
  })

  return [
    { method: 'GET', pattern: /^\/api\/graphify$/, handler: () => ok({ graphs: graphify.catalog(), writable: graphify.writable && guard !== undefined, webAvailable: web.available, webProblem: web.problem }) },
    { method: 'GET', pattern: /^\/api\/graphify\/folders$/, handler: () => ok(graphify.folders()) },
    { method: 'GET', pattern: /^\/api\/graphify\/browse$/, handler: ({ req }) => (requireGuard().adminRead(req), ok(graphify.browse(param(query(req), 'path')))) },
    {
      method: 'POST',
      pattern: /^\/api\/graphify\/folders$/,
      handler: async ({ req, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        const body = bodyOf(await readBody())
        g.confirmed(body)
        graphify.setFolders(body.folders)
        return ok(graphify.folders())
      },
    },
    { method: 'GET', pattern: /^\/api\/graphify\/activity$/, handler: ({ req }) => (requireGuard().adminRead(req), ok(graphify.activity())) },
    read('summary', async (id) => summarize(await graphify.load(id))),
    read('graph', async (id, req) => {
      const raw = query(req).get('limit')
      const limit = raw === null ? DEFAULT_LIMIT : Number(raw)
      if (raw !== null && (raw.trim() === '' || !Number.isInteger(limit) || limit < 1)) throw new ApiError(400, '"limit" pozitif bir tam sayı olmalı')
      return limitedGraph(await graphify.load(id), limit)
    }),
    read('search', async (id, req) => ({ results: searchNodes(await graphify.load(id), param(query(req), 'q')) })),
    read('node', async (id, req) => {
      const info = explainNode(await graphify.load(id), param(query(req), 'id'))
      if (!info) throw new ApiError(404, 'Düğüm bulunamadı')
      return info
    }),
    read('path', async (id, req) => {
      const q = query(req)
      const from = param(q, 'from')
      const to = param(q, 'to')
      if (!from || !to) throw new ApiError(400, '"from" ve "to" gerekli')
      const found = shortestPath(await graphify.load(id), from, to)
      if (!found) throw new ApiError(404, 'Bu iki düğüm arasında yol yok')
      return found
    }),
    read('report', async (id) => ({ text: await graphify.report(id) })),
    {
      method: 'POST',
      pattern: /^\/api\/graphify\/generate$/,
      handler: async ({ req, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        const body = bodyOf(await readBody())
        g.confirmed(body)
        return ok(graphify.generate(body.source, body.name), 202)
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/graphify\/cancel$/,
      handler: async ({ req, readBody }) => {
        const g = requireGuard()
        g.admin(req)
        g.confirmed(bodyOf(await readBody()))
        return ok(graphify.cancel())
      },
    },
  ]
}
