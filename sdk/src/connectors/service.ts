import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { clean } from '../client/format.ts'
import type { LogFn } from '../lib/logger.ts'
import { readPlain, writePrivateAtomic } from '../lib/private-files.ts'
import { ApiError } from '../server/errors.ts'
import { fillTemplate, parseDefinition, valueAt, type ConnectorDefinition } from './definition.ts'
import { EgressError, type Requester } from './egress.ts'

const MAX_TEXT_CHARS = 20_000
const MAX_CITATIONS = 20
const MAX_URL_CHARS = 500
const MAX_DEFINITION_BYTES = 20_000
const MAX_DEFINITIONS = 20
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
const INVISIBLE = /[\p{Cf}\u{E0000}-\u{E007F}\u2028\u2029]/gu

export interface ConnectorField {
  readonly name: string
  readonly required: boolean
  readonly maxLength: number
}

export interface ConnectorInfo {
  readonly name: string
  readonly description: string
  readonly host: string
  readonly keyEnv: string
  readonly enabled: boolean
  /** Switched on once, but its definition file has changed since: it is off until it is switched on again. */
  readonly changedSinceEnabled: boolean
  /** The key is present in the environment of this process. Its value is never exposed. */
  readonly keySet: boolean
  readonly fields: readonly ConnectorField[]
  readonly limits: { readonly perMinute: number; readonly perDay: number }
  readonly usage: { readonly lastMinute: number; readonly lastDay: number }
}

export interface ConnectorResult {
  readonly text: string
  readonly citations: readonly string[]
}

export interface ConnectorService {
  list(): readonly ConnectorInfo[]
  /** Definition files that could not be used, with a short reason each. */
  problems(): readonly { readonly file: string; readonly problem: string }[]
  /** Calls the service. Throws ApiError: 400 input, 403 off, 404 unknown, 429 limit, 502 answer, 503 no key or no network. */
  call(name: string, input: unknown, signal?: AbortSignal): Promise<ConnectorResult>
  /** Turns a connector on or off. Throws ApiError 404 for an unknown name. */
  setEnabled(name: string, enabled: boolean): ConnectorInfo
  /** Checks a new definition (the same checks as `add`) without saving anything. */
  validate(raw: unknown): { readonly ok: true; readonly name: string; readonly host: string; readonly keyEnv: string } | { readonly ok: false; readonly problem: string; readonly taken?: boolean }
  /** Saves a new definition as `<name>.json`. It starts switched off. Throws ApiError 400 (invalid or too many) or 409 (name taken). */
  add(raw: unknown): ConnectorInfo
  /** Deletes a definition file and switches the connector off. Throws ApiError 404. */
  remove(name: string): void
}

export interface ConnectorServiceOptions {
  /** Folder of `<name>.json` definitions. */
  readonly dir: string
  /** Where the names of the enabled connectors are saved (JSON, mode 600). */
  readonly stateFile: string
  /** The environment that holds the keys, read at call time. */
  readonly env: () => Readonly<Record<string, string | undefined>>
  readonly requester: Requester
  /** Where the call times are kept, so a restart does not reset the limits (JSON, mode 600). Without it they are kept in memory only. */
  readonly usageFile?: string
  /** The most calls per day for any connector, whatever its definition says. */
  readonly maxPerDay?: number
  readonly now?: () => number
  readonly log?: LogFn
}

interface Loaded {
  readonly definitions: readonly ConnectorDefinition[]
  readonly problems: readonly { readonly file: string; readonly problem: string }[]
}

function loadDefinitions(dir: string): Loaded {
  let files: string[]
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json')).sort()
  } catch {
    return { definitions: [], problems: [] }
  }
  const definitions: ConnectorDefinition[] = []
  const problems: { file: string; problem: string }[] = []
  for (const file of files) {
    const text = readPlain(path.join(dir, file))
    if (text === undefined || text.length > MAX_DEFINITION_BYTES) {
      problems.push({ file, problem: 'file is not a plain file of a sensible size' })
      continue
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      problems.push({ file, problem: 'not valid JSON' })
      continue
    }
    const parsed = parseDefinition(raw)
    if (!parsed.ok) problems.push({ file, problem: parsed.problem })
    else if (parsed.definition.name !== file.slice(0, -'.json'.length)) problems.push({ file, problem: 'name must match the file name' })
    else if (definitions.some((existing) => existing.name === parsed.definition.name)) problems.push({ file, problem: 'duplicate name' })
    else if (definitions.some((existing) => existing.keyEnv === parsed.definition.keyEnv && existing.host !== parsed.definition.host)) problems.push({ file, problem: `${parsed.definition.keyEnv} is already used with another host` })
    else definitions.push(parsed.definition)
  }
  return { definitions, problems }
}

/** A fingerprint of the whole definition: what it was when someone switched it on. Any later change makes it off again. */
function fingerprint(definition: ConnectorDefinition): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, canonical(item)]))
    return value
  }
  return createHash('sha256').update(JSON.stringify(canonical(definition))).digest('hex')
}

/** The connectors switched on, each with the fingerprint it had then. An entry of the old form (a bare name) counts as off. */
function readEnabled(stateFile: string): ReadonlyMap<string, string> {
  const text = readPlain(stateFile, 100_000)
  if (text === undefined) return new Map()
  try {
    const parsed: unknown = JSON.parse(text)
    const entries = typeof parsed === 'object' && parsed !== null ? (parsed as { enabled?: unknown }).enabled : undefined
    return new Map((Array.isArray(entries) ? entries : []).flatMap((entry): [string, string][] => {
      const { name, fingerprint: print } = (typeof entry === 'object' && entry !== null ? entry : {}) as { name?: unknown; fingerprint?: unknown }
      return typeof name === 'string' && typeof print === 'string' ? [[name, print]] : []
    }))
  } catch {
    return new Map()
  }
}

/** Call times of the last day, per connector, from the usage file. Anything that is not a plausible time is dropped. */
function readUsage(file: string, now: number): ReadonlyMap<string, readonly number[]> {
  const text = readPlain(file, 1_000_000)
  if (text === undefined) return new Map()
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map()
    return new Map(Object.entries(parsed).map(([name, times]): [string, readonly number[]] => [name, (Array.isArray(times) ? times : []).filter((at): at is number => typeof at === 'number' && Number.isFinite(at) && at > now - DAY_MS && at <= now + MINUTE_MS).slice(-10_000)]))
  } catch {
    return new Map()
  }
}

/** One input value: text of the declared length, control characters removed. */
function checkedInput(definition: ConnectorDefinition, raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ApiError(400, '"input" must be an object')
  const given = raw as Record<string, unknown>
  const unknownField = Object.keys(given).find((key) => !Object.hasOwn(definition.input, key))
  if (unknownField) throw new ApiError(400, `Unknown input field: ${clean(unknownField).slice(0, 40)}`)
  const result: Record<string, string> = {}
  for (const [field, rule] of Object.entries(definition.input)) {
    const value = given[field]
    if (value === undefined) {
      if (rule.required) throw new ApiError(400, `Input field "${field}" is required`)
      continue
    }
    if (typeof value !== 'string') throw new ApiError(400, `Input field "${field}" must be text`)
    const text = clean(value).trim()
    if (text === '' && rule.required) throw new ApiError(400, `Input field "${field}" must not be empty`)
    if (text.length > rule.maxLength) throw new ApiError(400, `Input field "${field}" must be at most ${rule.maxLength} characters`)
    result[field] = text
  }
  return result
}

function authHeaders(definition: ConnectorDefinition, key: string): Record<string, string> {
  if (definition.auth.scheme === 'none') return { [definition.auth.header]: key }
  return { [definition.auth.header]: `Bearer ${key}` }
}

function citationsOf(data: unknown, path: string | undefined): readonly string[] {
  const value = path === undefined ? undefined : valueAt(data, path)
  if (!Array.isArray(value)) return []
  return value
    .flatMap((entry) => {
      const url = typeof entry === 'string' ? entry : typeof entry === 'object' && entry !== null && typeof (entry as { url?: unknown }).url === 'string' ? (entry as { url: string }).url : undefined
      return url !== undefined && url.length <= MAX_URL_CHARS && /^https:\/\/[^\s]+$/.test(url) ? [clean(url).replace(INVISIBLE, '')] : []
    })
    .slice(0, MAX_CITATIONS)
}

/**
 * Calls outside services described by definition files. The definition names ONE host and ONE key variable; the call
 * goes through the requester only. Off until someone turns it on, limited per minute and per day, and the query text and
 * the key never reach the log or an error message.
 */
export function createConnectorService(options: ConnectorServiceOptions): ConnectorService {
  const now = options.now ?? Date.now
  const log: LogFn = options.log ?? (() => {})
  // Bookkeeping only: replaced, never edited in place. With a usage file the file is the truth, so another process sees it too.
  let memory: ReadonlyMap<string, readonly number[]> = new Map()
  const usageNow = (): ReadonlyMap<string, readonly number[]> => (options.usageFile ? readUsage(options.usageFile, now()) : memory)

  const recent = (name: string): readonly number[] => (usageNow().get(name) ?? []).filter((at) => at > now() - DAY_MS)
  const perDayOf = (definition: ConnectorDefinition): number => Math.min(definition.limits.perDay, options.maxPerDay ?? Number.POSITIVE_INFINITY)
  const usage = (name: string): ConnectorInfo['usage'] => {
    const times = recent(name)
    return { lastMinute: times.filter((at) => at > now() - MINUTE_MS).length, lastDay: times.length }
  }
  const info = (definition: ConnectorDefinition, enabled: ReadonlyMap<string, string>): ConnectorInfo => {
    const stored = enabled.get(definition.name)
    const on = stored !== undefined && stored === fingerprint(definition)
    return {
      name: definition.name,
      description: definition.description,
      host: definition.host,
      keyEnv: definition.keyEnv,
      enabled: on,
      changedSinceEnabled: stored !== undefined && !on,
      keySet: (options.env()[definition.keyEnv] ?? '') !== '',
      fields: Object.entries(definition.input).map(([name, rule]) => ({ name, required: rule.required, maxLength: rule.maxLength })),
      limits: { perMinute: definition.limits.perMinute, perDay: perDayOf(definition) },
      usage: usage(definition.name),
    }
  }
  const find = (name: string): ConnectorDefinition => {
    const definition = loadDefinitions(options.dir).definitions.find((entry) => entry.name === name)
    if (!definition) throw new ApiError(404, `Unknown connector: ${clean(name).slice(0, 40)}`)
    return definition
  }
  const record = (name: string): void => {
    const next = new Map([...usageNow()].map(([key, times]): [string, readonly number[]] => [key, times.filter((at) => at > now() - DAY_MS)]))
    next.set(name, [...(next.get(name) ?? []), now()])
    memory = next
    if (!options.usageFile) return
    try {
      fs.mkdirSync(path.dirname(options.usageFile), { recursive: true })
      writePrivateAtomic(options.usageFile, `${JSON.stringify(Object.fromEntries(next))}\n`)
    } catch {
      log('warn', 'connector usage could not be saved')
    }
  }

  const check = (raw: unknown): ReturnType<ConnectorService['validate']> => {
    const parsed = parseDefinition(raw)
    if (!parsed.ok) return { ok: false, problem: parsed.problem }
    const { definitions } = loadDefinitions(options.dir)
    const definition = parsed.definition
    if (definitions.some((existing) => existing.name === definition.name) || fs.existsSync(path.join(options.dir, `${definition.name}.json`))) return { ok: false, problem: `A service named "${definition.name}" already exists`, taken: true }
    if (definitions.length >= MAX_DEFINITIONS) return { ok: false, problem: `At most ${MAX_DEFINITIONS} services can be defined` }
    if (definitions.some((existing) => existing.keyEnv === definition.keyEnv && existing.host !== definition.host)) return { ok: false, problem: `${definition.keyEnv} is already used with another host` }
    return { ok: true, name: definition.name, host: definition.host, keyEnv: definition.keyEnv }
  }

  return {
    validate: check,
    add(raw) {
      const checked = check(raw)
      if (!checked.ok) throw new ApiError(checked.taken ? 409 : 400, checked.problem)
      const definition = (parseDefinition(raw) as { definition: ConnectorDefinition }).definition
      fs.mkdirSync(options.dir, { recursive: true })
      // "wx": never over an existing file, so two people adding the same name cannot replace each other's.
      fs.writeFileSync(path.join(options.dir, `${definition.name}.json`), `${JSON.stringify(definition, null, 2)}\n`, { flag: 'wx', mode: 0o644 })
      log('info', 'connector defined', { connector: definition.name, host: definition.host })
      return info(definition, readEnabled(options.stateFile))
    },
    remove(name) {
      const file = path.join(options.dir, `${name}.json`)
      const entry = /^[a-z][a-z0-9-]{0,39}$/.test(name) ? fs.lstatSync(file, { throwIfNoEntry: false }) : undefined
      // A link is never followed: the file behind it is not ours to delete.
      if (!entry?.isFile()) throw new ApiError(404, `Unknown connector: ${clean(name).slice(0, 40)}`)
      fs.unlinkSync(file)
      const next = new Map(readEnabled(options.stateFile))
      if (next.delete(name)) writePrivateAtomic(options.stateFile, `${JSON.stringify({ enabled: [...next].sort(([a], [b]) => (a < b ? -1 : 1)).map(([entryName, print]) => ({ name: entryName, fingerprint: print })) }, null, 2)}\n`)
      log('info', 'connector removed', { connector: name })
    },
    list() {
      const enabled = readEnabled(options.stateFile)
      return loadDefinitions(options.dir).definitions.map((definition) => info(definition, enabled))
    },
    problems: () => loadDefinitions(options.dir).problems,

    setEnabled(name, enabled) {
      const definition = find(name)
      const next = new Map(readEnabled(options.stateFile))
      if (enabled) next.set(name, fingerprint(definition))
      else next.delete(name)
      fs.mkdirSync(path.dirname(options.stateFile), { recursive: true })
      writePrivateAtomic(options.stateFile, `${JSON.stringify({ enabled: [...next].sort(([a], [b]) => (a < b ? -1 : 1)).map(([entry, print]) => ({ name: entry, fingerprint: print })) }, null, 2)}\n`)
      log('info', 'connector switched', { connector: name, enabled })
      return info(definition, next)
    },

    async call(name, rawInput, signal) {
      const definition = find(name)
      const stored = readEnabled(options.stateFile).get(name)
      if (stored === undefined) throw new ApiError(403, `Connector "${name}" is switched off. Turn it on in the panel first.`)
      if (stored !== fingerprint(definition)) throw new ApiError(403, `Connector "${name}" was changed after it was switched on. Check it and switch it on again in the panel.`)
      const key = options.env()[definition.keyEnv]
      if (!key) throw new ApiError(503, `The key ${definition.keyEnv} is not set. Add it in the panel and restart the agent API.`)
      const input = checkedInput(definition, rawInput)

      const times = recent(name)
      if (times.filter((at) => at > now() - MINUTE_MS).length >= definition.limits.perMinute) throw new ApiError(429, `Connector "${name}" is limited to ${definition.limits.perMinute} calls per minute`)
      if (times.length >= perDayOf(definition)) throw new ApiError(429, `Connector "${name}" is limited to ${perDayOf(definition)} calls per day`)
      record(name) // counted before the request: a failing service still costs

      const query = definition.request.query ? new URLSearchParams(Object.entries(fillTemplate(definition.request.query, input))).toString() : ''
      const body = definition.method === 'POST' ? JSON.stringify(fillTemplate(definition.request.body ?? {}, input)) : undefined
      const startedAt = now()
      let response
      try {
        response = await options.requester({
          host: definition.host,
          method: definition.method,
          path: query ? `${definition.path}?${query}` : definition.path,
          headers: { accept: 'application/json', 'user-agent': 'local-agents-connector', ...(body !== undefined && { 'content-type': 'application/json' }), ...definition.headers, ...authHeaders(definition, key) },
          ...(body !== undefined && { body }),
          timeoutMs: definition.limits.timeoutMs,
          maxBytes: definition.limits.maxResponseBytes,
          ...(signal && { signal }),
        })
      } catch (error) {
        const kind = error instanceof EgressError ? error.kind : 'failed'
        log('warn', 'connector call failed', { connector: name, kind })
        throw new ApiError(503, kind === 'timeout' ? `Connector "${name}" timed out` : kind === 'too-large' ? `Connector "${name}" answered with too much data` : `Connector "${name}" could not be reached`)
      }
      log('info', 'connector called', { connector: name, status: response.status, durationMs: now() - startedAt, queryChars: Object.values(input).reduce((sum, value) => sum + value.length, 0) })

      if (response.status < 200 || response.status >= 300) throw new ApiError(502, `Connector "${name}" answered with status ${response.status}`)
      let data: unknown
      try {
        data = JSON.parse(response.body)
      } catch {
        throw new ApiError(502, `Connector "${name}" did not answer with JSON`)
      }
      const text = valueAt(data, definition.response.text)
      if (typeof text !== 'string') throw new ApiError(502, `Connector "${name}" answered in an unexpected shape`)
      return { text: clean(text).replace(INVISIBLE, '').slice(0, MAX_TEXT_CHARS), citations: citationsOf(data, definition.response.citations) }
    },
  }
}
