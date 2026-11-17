import { draftWithAi, type AiRunner, type DraftKind, type DraftLanguage } from '../generator/ai.ts'
import { cloneContent, improveContent, prepareCreate } from '../generator/core.ts'
import { lineDiff } from '../generator/diff.ts'
import { KINDS, type KindName } from '../generator/kinds.ts'
import { isValidModel } from '../generator/spec.ts'
import { ApiError } from '../server/errors.ts'
import type { Route } from '../server/router.ts'
import type { Guard } from './admin/guard.ts'
import { panelSpec, type ItemStore } from './items.ts'
import { etagOf } from './project/file-io.ts'
import { splitFrontmatter } from '../subagents/load-md.ts'

const hasFrontmatter = (text: string): boolean => /^---\r?\n[\s\S]*?\r?\n---/.test(text)

export interface StudioDeps {
  readonly store: ItemStore
  /** The model runner. Present only when the panel was started with --allow-ai. */
  readonly ai?: AiRunner
  /** Present with the administrator key; the AI routes need it. */
  readonly guard?: Guard
}

const KIND = '(?<kind>[a-z]+)'
const NAME = '(?<name>[a-z0-9-]+)'
const MAX_REQUEST = 2_000
const KIND_NAMES: readonly string[] = ['agent', 'skill', 'command']

const object = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(400, 'Body must be a JSON object')
  return value as Record<string, unknown>
}

function kindOf(raw: string): KindName {
  if (!KIND_NAMES.includes(raw)) throw new ApiError(404, 'Not found')
  return raw as KindName
}

function aiRequest(body: Record<string, unknown>): { request: string; language?: DraftLanguage; model?: string } {
  const request = typeof body.request === 'string' ? body.request.trim() : ''
  if (request === '' || request.length > MAX_REQUEST) throw new ApiError(400, `"request" must be 1 to ${MAX_REQUEST} characters`)
  if (body.language !== undefined && body.language !== 'en' && body.language !== 'tr') throw new ApiError(400, '"language" must be en or tr')
  if (body.model !== undefined && (typeof body.model !== 'string' || !isValidModel(body.model))) throw new ApiError(400, '"model" must be a model alias or a claude-* id')
  return { request, language: body.language as DraftLanguage | undefined, model: body.model as string | undefined }
}

/** Generator features for the panel: preview, copy and (with --allow-ai) model drafts and rewrites. Nothing here writes except `clone`. */
export function studioRoutes({ store, ai, guard }: StudioDeps): readonly Route[] {
  // A model call costs usage, so only one runs at a time.
  let busy = false
  async function exclusively<T>(work: () => Promise<T>): Promise<T> {
    if (busy) throw new ApiError(429, 'Başka bir yapay zekâ isteği sürüyor; bitmesini bekleyin.')
    busy = true
    try {
      return await work()
    } finally {
      busy = false
    }
  }

  function requireAi(req: Parameters<Guard['admin']>[0], body: unknown): AiRunner {
    if (!ai || !guard) throw new ApiError(404, 'Yapay zekâ özellikleri kapalı. Paneli --allow-ai ile başlatın.')
    guard.admin(req)
    guard.confirmed(body)
    return ai
  }

  return [
    {
      method: 'POST',
      pattern: new RegExp(`^/api/studio/${KIND}/preview$`),
      handler: async ({ params, readBody }) => {
        const kind = kindOf(params.kind)
        const { spec } = object(await readBody())
        const prepared = prepareCreate(KINDS[kind], panelSpec(kind, object(spec)), { existing: store.existing(kind), force: false, allowRisky: false })
        return { status: 200, data: prepared.ok ? { ...prepared, exists: false } : prepared }
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/studio/${KIND}/clone$`),
      handler: async ({ params, readBody }) => {
        const kind = kindOf(params.kind)
        const body = object(await readBody())
        if (typeof body.from !== 'string' || typeof body.name !== 'string') throw new ApiError(400, '"from" and "name" are required')
        if (body.description !== undefined && typeof body.description !== 'string') throw new ApiError(400, '"description" must be a string')

        const copy = cloneContent(store.read(kind, body.from), body.name, body.description)
        if (!copy.ok) throw new ApiError(422, copy.errors.join('; '))
        return { status: 201, data: await store.createFromText(kind, copy.value.name, copy.value.content, { confirmRisky: body.confirmRisky === true }) }
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/studio/${KIND}/draft$`),
      handler: async ({ req, params, readBody }) => {
        const kind = kindOf(params.kind)
        const body = object(await readBody())
        const run = requireAi(req, body)
        const { request, language, model } = aiRequest(body)

        const existing = store.existing(kind)
        const draft = await exclusively(() =>
          draftWithAi({
            description: request,
            kind: kind as DraftKind,
            toolPreset: 'read-only',
            run,
            existing,
            language,
            model,
            check: (candidate) => {
              const prepared = prepareCreate(KINDS[kind], panelSpec(kind, candidate), { existing, force: false, allowRisky: false })
              return prepared.ok ? [] : prepared.errors
            },
          }),
        ).catch((error: unknown) => {
          if (error instanceof ApiError) throw error
          throw new ApiError(502, error instanceof Error ? error.message : 'AI draft failed')
        })
        return { status: 200, data: { draft } }
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/api/studio/${KIND}/${NAME}/improve$`),
      handler: async ({ req, params, readBody }) => {
        const kind = kindOf(params.kind)
        const body = object(await readBody())
        const run = requireAi(req, body)
        const { request, language, model } = aiRequest(body)

        const before = store.read(kind, params.name)
        const etag = etagOf(before)
        const after = await exclusively(() =>
          improveContent({ kind: KINDS[kind], kindName: kind as DraftKind, name: params.name, before, request, run, model, language }),
        ).catch((error: unknown) => {
          if (error instanceof ApiError) throw error
          throw new ApiError(502, error instanceof Error ? error.message : 'AI rewrite failed')
        })

        const { meta, body: newBody } = hasFrontmatter(after) ? splitFrontmatter(after) : { meta: {} as Record<string, string>, body: after.trim() }
        return {
          status: 200,
          data: { description: meta.description, body: newBody, diff: lineDiff(before, after), etag },
        }
      },
    },
  ]
}
