import { ApiError } from '../../server/errors.ts'
import type { Route } from '../../server/router.ts'
import { DOC_GROUPS, type DocGroup, type DocStore } from './docs.ts'

const GROUP = '(?<group>[a-z]+)'
const NAME = '(?<name>[A-Za-z0-9._%-]+)'

function groupOf(raw: string): DocGroup {
  if (!(DOC_GROUPS as readonly string[]).includes(raw)) throw new ApiError(404, 'Not found')
  return raw as DocGroup
}

/** Rules and contexts: list, read, save, diff. */
export function docRoutes(docs: DocStore): readonly Route[] {
  return [
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}$`), handler: ({ params }) => ({ status: 200, data: docs.list(groupOf(params.group)) }) },
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}$`), handler: async ({ params }) => ({ status: 200, data: await docs.get(groupOf(params.group), decodeURIComponent(params.name)) }) },
    {
      method: 'PUT',
      pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}$`),
      handler: async ({ params, readBody }) => ({ status: 200, data: await docs.save(groupOf(params.group), decodeURIComponent(params.name), await readBody()) }),
    },
    { method: 'GET', pattern: new RegExp(`^/api/docs/${GROUP}/${NAME}/diff$`), handler: async ({ params }) => ({ status: 200, data: { diff: await docs.diff(groupOf(params.group), decodeURIComponent(params.name)) } }) },
  ]
}
