import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import type { Guard } from '../admin/guard.ts'
import { DOC_GROUPS, type DocGroup, type DocStore } from './docs.ts'

const GROUP = '(?<group>[a-z]+)'
const NAME = '(?<name>[A-Za-z0-9._%-]+)'

function groupOf(raw: string): DocGroup {
  if (!(DOC_GROUPS as readonly string[]).includes(raw)) throw new ApiError(404, 'Not found')
  return raw as DocGroup
}

/** Rules and contexts: list, read, save, diff. */
const decode = (raw: string): string => {
  try {
    return decodeURIComponent(raw)
  } catch {
    throw new ApiError(404, 'Not found')
  }
}

/** Rules and contexts are instructions every plugin session reads, so saving needs the administrator key and a confirmation. */
export function docRoutes(docs: DocStore, guard: Guard): readonly Route[] {
  return [
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}$`), handler: ({ params }) => ({ status: 200, data: docs.list(groupOf(params.group)) }) },
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}$`), handler: async ({ params }) => ({ status: 200, data: await docs.get(groupOf(params.group), decode(params.name)) }) },
    {
      method: 'PUT',
      pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}$`),
      handler: async ({ req, params, readBody }) => {
        guard.admin(req)
        const body = await readBody()
        guard.confirmed(body)
        return { status: 200, data: await docs.save(groupOf(params.group), decode(params.name), body) }
      },
    },
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}/diff$`), handler: async ({ params }) => ({ status: 200, data: { diff: await docs.diff(groupOf(params.group), decode(params.name)) } }) },
  ]
}
