import path from 'node:path'
import fs from 'node:fs'

import { FULL_MODEL_ID } from '../generator/spec.ts'
import { readPlain, writePrivateAtomic } from '../lib/private-files.ts'
import { ApiError } from '../server/errors.ts'

const ALIASES = [
  { id: 'sonnet', label: 'Sonnet', note: 'Balanced: most work' },
  { id: 'opus', label: 'Opus', note: 'Deepest reasoning' },
  { id: 'haiku', label: 'Haiku', note: 'Fast and cheap' },
  { id: 'fable', label: 'Fable', note: 'Latest and most capable' },
] as const

const MAX_CUSTOM = 50
const MAX_LABEL = 60
const MAX_NOTE = 200
const MAX_ID = 100

export interface ModelEntry {
  readonly id: string
  readonly label: string
  readonly note?: string
  /** `alias`: built in; `custom`: added by a person. */
  readonly kind: 'alias' | 'custom'
  readonly addedAt?: number
}

export interface ModelCatalog {
  /** The aliases first, then the added models in the order they were added. */
  list(): readonly ModelEntry[]
  /** True for an alias or an added model. Used to decide which models a run may ask for. */
  has(id: string): boolean
  /** Adds a full `claude-*` id. Throws ApiError 400 (invalid or full) or 409 (already there). */
  add(input: unknown): ModelEntry
  /** Removes an added model. Throws ApiError 400 (an alias) or 404. */
  remove(id: string): void
}

export interface ModelCatalogOptions {
  /** Where the added models are saved (JSON, mode 600). */
  readonly file: string
  readonly now?: () => number
}

const isAlias = (id: string): boolean => ALIASES.some((alias) => alias.id === id)
const stripControl = (value: string): string => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function toCustom(raw: unknown): ModelEntry | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length > MAX_ID || !FULL_MODEL_ID.test(raw.id) || isAlias(raw.id)) return undefined
  const label = typeof raw.label === 'string' ? stripControl(raw.label).slice(0, MAX_LABEL) : ''
  const note = typeof raw.note === 'string' ? stripControl(raw.note).slice(0, MAX_NOTE) : ''
  return {
    id: raw.id,
    label: label || raw.id,
    ...(note && { note }),
    kind: 'custom',
    ...(typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt) && { addedAt: raw.addedAt }),
  }
}

/** The model names a run may ask for. Every read re-checks the saved file, so a hand-edited or damaged file adds nothing unsafe. */
export function createModelCatalog(options: ModelCatalogOptions): ModelCatalog {
  const { file } = options
  const now = options.now ?? Date.now

  const readCustom = (): readonly ModelEntry[] => {
    const text = readPlain(file)
    if (text === undefined) return []
    try {
      const parsed: unknown = JSON.parse(text)
      const models = isRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : []
      const seen = new Set<string>()
      return models.flatMap((raw) => {
        const entry = toCustom(raw)
        if (!entry || seen.has(entry.id)) return []
        seen.add(entry.id)
        return [entry]
      }).slice(0, MAX_CUSTOM)
    } catch {
      return []
    }
  }

  const save = (custom: readonly ModelEntry[]): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writePrivateAtomic(file, `${JSON.stringify({ models: custom.map(({ kind: _kind, ...rest }) => rest) }, null, 2)}\n`)
  }

  const list = (): readonly ModelEntry[] => [...ALIASES.map((alias): ModelEntry => ({ ...alias, kind: 'alias' })), ...readCustom()]

  return {
    list,
    has: (id) => list().some((entry) => entry.id === id),
    add(input) {
      if (!isRecord(input) || typeof input.id !== 'string' || input.id.length > MAX_ID || !FULL_MODEL_ID.test(input.id) || isAlias(input.id)) {
        throw new ApiError(400, `"id" must be a full model id that starts with claude- (at most ${MAX_ID} characters)`)
      }
      if (input.label !== undefined && (typeof input.label !== 'string' || input.label.length > MAX_LABEL)) throw new ApiError(400, `"label" must be text of at most ${MAX_LABEL} characters`)
      if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > MAX_NOTE)) throw new ApiError(400, `"note" must be text of at most ${MAX_NOTE} characters`)
      const custom = readCustom()
      if (custom.some((entry) => entry.id === input.id)) throw new ApiError(409, 'This model is already in the catalog')
      if (custom.length >= MAX_CUSTOM) throw new ApiError(400, `At most ${MAX_CUSTOM} models can be added`)
      const entry = toCustom({ ...input, addedAt: now() })
      if (!entry) throw new ApiError(400, 'The model could not be added')
      save([...custom, entry])
      return entry
    },
    remove(id) {
      if (isAlias(id)) throw new ApiError(400, 'A built-in alias cannot be removed')
      const custom = readCustom()
      if (!custom.some((entry) => entry.id === id)) throw new ApiError(404, 'Model not found')
      save(custom.filter((entry) => entry.id !== id))
    },
  }
}
