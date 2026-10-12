import { z } from 'zod'

import { isAllowedHost } from './egress.ts'

/** Headers a definition may never set: they carry identity or change how the request is framed. */
const FORBIDDEN_HEADERS = new Set(['authorization', 'x-api-key', 'proxy-authorization', 'cookie', 'host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'upgrade', 'accept', 'user-agent', 'te', 'expect', 'keep-alive', 'trailer', 'proxy-connection'])
const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,29})\}\}/g
const MAX_TEMPLATE_DEPTH = 6
const MAX_TEMPLATE_NODES = 100

/**
 * A dotted path into a JSON answer, such as `choices.0.message.content`. A part like `type=message` picks the first item of
 * an array whose `type` is the text `message`, so an answer whose items come in a changing order can still be read.
 * No prototype names.
 */
const PART = '[A-Za-z0-9_]+(?:=[A-Za-z0-9_-]+)?'
const JSON_PATH = new RegExp(`^${PART}(?:\\.${PART}){0,7}$`)
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

const isPath = (value: string): boolean => JSON_PATH.test(value) && !value.split(/[.=]/).some((segment) => FORBIDDEN_SEGMENTS.has(segment))

const jsonLeaf: z.ZodType<unknown> = z.lazy(() => z.union([z.string().max(2000), z.number(), z.boolean(), z.null(), z.array(jsonLeaf).max(20), z.record(z.string().max(60), jsonLeaf)]))

export const definitionSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    description: z.string().min(1).max(300),
    host: z.string().refine(isAllowedHost, 'host must be a public DNS name'),
    method: z.enum(['GET', 'POST']),
    path: z.string().regex(/^\/[A-Za-z0-9._~\-/]{0,200}$/).refine((value) => !value.split('/').includes('..'), 'path must not climb'),
    /** The variable in .env that holds the key. It must end in _API_KEY so that agents never inherit it. */
    keyEnv: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}_API_KEY$/),
    auth: z.object({ header: z.enum(['authorization', 'x-api-key']).default('authorization'), scheme: z.enum(['Bearer', 'none']).default('Bearer') }).strict().default({ header: 'authorization', scheme: 'Bearer' }),
    headers: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).refine((name) => !FORBIDDEN_HEADERS.has(name), 'header not allowed'), z.string().regex(/^[\x20-\x7e]{0,100}$/)).default({}),
    input: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), z.object({ maxLength: z.number().int().min(1).max(8000), required: z.boolean().default(true) }).strict()).refine((fields) => Object.keys(fields).length >= 1 && Object.keys(fields).length <= 8, 'one to eight input fields'),
    /** POST: the JSON body. GET: the query. Strings may hold {{field}} placeholders. */
    request: z.object({ body: z.record(z.string().max(60), jsonLeaf).optional(), query: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), z.string().max(2000)).optional() }).strict().default({}),
    response: z.object({ text: z.string().refine(isPath, 'text must be a dotted path'), citations: z.string().refine(isPath, 'citations must be a dotted path').optional() }).strict(),
    limits: z
      .object({
        timeoutMs: z.number().int().min(1000).max(60_000).default(30_000),
        maxResponseBytes: z.number().int().min(1000).max(2_000_000).default(1_000_000),
        perMinute: z.number().int().min(1).max(60).default(5),
        perDay: z.number().int().min(1).max(10_000).default(100),
      })
      .strict()
      .default({ timeoutMs: 30_000, maxResponseBytes: 1_000_000, perMinute: 5, perDay: 100 }),
  })
  .strict()

export type ConnectorDefinition = z.infer<typeof definitionSchema>

/** Every {{placeholder}} in the strings of a template, with how many nodes it has (to bound the walk). */
function placeholdersIn(value: unknown, depth = 0, counter = { nodes: 0 }): string[] {
  counter.nodes += 1
  if (depth > MAX_TEMPLATE_DEPTH || counter.nodes > MAX_TEMPLATE_NODES) throw new Error('request template is too deep or too large')
  if (typeof value === 'string') return [...value.matchAll(PLACEHOLDER)].map((match) => match[1])
  if (Array.isArray(value)) return value.flatMap((item) => placeholdersIn(item, depth + 1, counter))
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap((item) => placeholdersIn(item, depth + 1, counter))
  return []
}

export type ParsedDefinition = { readonly ok: true; readonly definition: ConnectorDefinition } | { readonly ok: false; readonly problem: string }

/** Validates one definition file's content. Never throws; the problem is short text for the panel. */
export function parseDefinition(raw: unknown): ParsedDefinition {
  const parsed = definitionSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, problem: `${issue.path.join('.') || 'definition'}: ${issue.message}` }
  }
  const definition = parsed.data
  // The key of the model account may only be sent to that account's own host.
  if (definition.keyEnv === 'ANTHROPIC_API_KEY' && definition.host !== 'api.anthropic.com') return { ok: false, problem: 'ANTHROPIC_API_KEY may only be used with api.anthropic.com' }
  if (definition.method === 'POST' && definition.request.query) return { ok: false, problem: 'request.query is only for GET' }
  if (definition.method === 'GET' && definition.request.body) return { ok: false, problem: 'request.body is only for POST' }
  try {
    const used = placeholdersIn(definition.request)
    const unknown = used.find((field) => !Object.hasOwn(definition.input, field))
    if (unknown) return { ok: false, problem: `request uses {{${unknown}}} that is not an input field` }
    const unused = Object.keys(definition.input).find((field) => !used.includes(field))
    if (unused) return { ok: false, problem: `input field "${unused}" is not used by the request` }
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : 'invalid request template' }
  }
  return { ok: true, definition }
}

/** Replaces {{field}} in every string of a template with the (already checked) input. Values are inserted as text, never re-read as placeholders or JSON. */
export function fillTemplate<T>(template: T, input: Readonly<Record<string, string>>): T {
  if (typeof template === 'string') return template.replace(PLACEHOLDER, (_match, field: string) => input[field] ?? '') as T
  if (Array.isArray(template)) return template.map((item) => fillTemplate(item, input)) as T
  if (typeof template === 'object' && template !== null) return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillTemplate(value, input)])) as T
  return template
}

/** The value at a dotted path of a parsed answer, or undefined. Own properties only; `key=text` searches an array. */
export function valueAt(data: unknown, dotted: string): unknown {
  let current: unknown = data
  for (const segment of dotted.split('.')) {
    const match = /^([A-Za-z0-9_]+)=(.+)$/.exec(segment)
    if (match) {
      if (!Array.isArray(current)) return undefined
      current = current.find((item) => typeof item === 'object' && item !== null && Object.hasOwn(item, match[1]) && (item as Record<string, unknown>)[match[1]] === match[2])
    } else if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined
      current = current[Number(segment)]
    } else if (typeof current === 'object' && current !== null && Object.hasOwn(current, segment)) {
      current = (current as Record<string, unknown>)[segment]
    } else {
      return undefined
    }
  }
  return current
}
