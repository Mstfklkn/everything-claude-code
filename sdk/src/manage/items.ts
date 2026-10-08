import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { KINDS, type KindName } from '../generator/kinds.ts'
import type { LintReport } from '../generator/lint.ts'
import { ApiError } from '../server/errors.ts'
import { splitFrontmatter } from '../subagents/load-md.ts'
import { applyEdit } from './frontmatter-edit.ts'
import type { GitInfo, GitState } from './git-info.ts'
import { MAX_BODY_CHARS, parseEdit, readFields } from './item-schema.ts'
import { riskOf, unblockedRisks } from './risk.ts'
import { readExisting, tryMeta } from '../generator/existing.ts'
import { delegateProblems } from '../generator/lint.ts'
import type { Described } from '../generator/similarity.ts'

export type { GitInfo } from './git-info.ts'

const DIRS: Readonly<Record<KindName, string>> = { agent: 'agents', skill: 'skills', command: 'commands' }
const KIND_NAMES = Object.keys(DIRS) as KindName[]
const MAX_FILE_CHARS = MAX_BODY_CHARS + 20_000

export interface ItemSummary {
  readonly kind: KindName
  readonly name: string
  readonly description: string
  readonly tools?: readonly string[]
  /** Skills preloaded into an agent (agents only). */
  readonly skills?: readonly string[]
}

export interface ItemDetail {
  readonly kind: KindName
  readonly name: string
  readonly fields: Readonly<Record<string, string | boolean | readonly string[]>>
  readonly body: string
  readonly etag: string
  readonly lint: LintReport
  readonly state: GitState
  /** Risky powers the file grants right now (shown as a warning). */
  readonly risky: readonly string[]
}

export interface ItemStore {
  list(): readonly ItemSummary[]
  get(kind: KindName, name: string): Promise<ItemDetail>
  /** Applies an untrusted edit request (see parseEdit) and returns the saved item. */
  save(kind: KindName, name: string, request: unknown): Promise<ItemDetail>
  /** Creates a new item from a generator spec. Agents are always read-only; skills and commands pre-approve nothing. */
  create(kind: KindName, spec: unknown): Promise<ItemDetail>
  diff(kind: KindName, name: string): Promise<string>
  /** Name, description and delegates of every item of a kind. */
  existing(kind: KindName): readonly Described[]
  /** The text of an existing item. Throws ApiError 404. */
  read(kind: KindName, name: string): string
  /** Creates an item from ready-made text (for example a copy). Risky powers need `confirmRisky`. */
  createFromText(kind: KindName, name: string, content: string, options: { readonly confirmRisky: boolean }): Promise<ItemDetail>
}

export interface StoreOptions {
  readonly root: string
  readonly git: GitInfo
}

const etagOf = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 16)

/** What the panel allows in a new item: agents are read-only and skills and commands pre-approve nothing, whatever the caller sends. */
export function panelSpec(kind: KindName, spec: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return kind === 'agent' ? { ...omit(spec, ['tools']), toolPreset: 'read-only' } : omit(spec, ['allowedTools', 'disableModelInvocation'])
}

function omit(spec: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(spec).filter(([key]) => !keys.includes(key)))
}

function splitSafely(content: string): { meta: Readonly<Record<string, string>>; body: string } {
  try {
    return splitFrontmatter(content)
  } catch {
    return { meta: {}, body: content.trim() }
  }
}

const skillsOf = (text: string): string[] => (tryMeta(text).skills ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const delegatesOf = (text: string): string[] => (tryMeta(text).delegates ?? '').split(',').map((d) => d.trim()).filter(Boolean)

/** Reads and edits agents, skills and commands under `root`. Paths are never taken from callers, only names that exist. */
export function createItemStore({ root, git }: StoreOptions): ItemStore {
  const dirOf = (kind: KindName): string => path.join(root, DIRS[kind])

  function locate(kind: KindName, name: string): { file: string; dir: string } {
    if (!KIND_NAMES.includes(kind) || typeof name !== 'string' || !KINDS[kind].names(dirOf(kind)).includes(name)) {
      throw new ApiError(404, 'Not found')
    }
    return { dir: dirOf(kind), file: KINDS[kind].filePath(dirOf(kind), name) }
  }

  async function stateOf(file: string): Promise<GitState> {
    return git.status(file).catch(() => 'unknown' as const)
  }

  async function detail(kind: KindName, name: string): Promise<ItemDetail> {
    const { file } = locate(kind, name)
    const content = fs.readFileSync(file, 'utf8')
    const { meta, body } = splitSafely(content)
    return {
      kind,
      name,
      fields: readFields(kind, meta),
      body,
      etag: etagOf(content),
      lint: KINDS[kind].lintFile(name, content),
      state: await stateOf(file),
      risky: riskOf(kind, content),
    }
  }

  function summarize(kind: KindName, name: string): ItemSummary {
    const { meta } = splitSafely(fs.readFileSync(KINDS[kind].filePath(dirOf(kind), name), 'utf8'))
    const fields = readFields(kind, meta)
    const tools = kind === 'agent' ? (fields.tools as string[]) : undefined
    const skills = kind === 'agent' ? (fields.skills as string[] | undefined) : undefined
    return { kind, name, description: String(fields.description), ...(tools && { tools }), ...(skills && skills.length > 0 && { skills }) }
  }

  /** An agent that others call must stay a leaf: delegation goes one level deep. Only a newly gained delegate list counts. */
  function newOrchestratorProblems(name: string, current: string, next: string): string[] {
    if (delegatesOf(current).length > 0 || delegatesOf(next).length === 0) return []
    const callers = readExisting(KINDS.agent, dirOf('agent')).filter((agent) => agent.name !== name && (agent.delegates ?? []).includes(name))
    return callers.length === 0 ? [] : [`"${name}" is called by ${callers.map((c) => c.name).join(', ')}, so it cannot call agents itself; delegation goes one level deep`]
  }

  /** Skills added by this edit must exist in skills/. Names that were already unknown do not block other edits. */
  function newSkillProblems(current: string, next: string): string[] {
    const known = new Set(KINDS.skill.names(dirOf('skill')))
    const before = new Set(skillsOf(current))
    return skillsOf(next).filter((skill) => !before.has(skill) && !known.has(skill)).map((skill) => `Unknown skill: ${skill} (there is no skill with that name)`)
  }

  function checkedWrite(kind: KindName, name: string, content: string, force: boolean): void {
    try {
      KINDS[kind].write({ dir: dirOf(kind), name, content, force })
    } catch (error) {
      const message = error instanceof Error ? error.message.replaceAll(root, '.') : 'Write failed'
      throw new ApiError(/already exists/.test(message) ? 409 : 422, message)
    }
  }

  return {
    list: () => KIND_NAMES.flatMap((kind) => KINDS[kind].names(dirOf(kind)).map((name) => summarize(kind, name))),

    get: detail,

    async save(kind, name, request) {
      const edit = parseEdit(kind, request)
      const { file } = locate(kind, name)
      const current = fs.readFileSync(file, 'utf8')
      if (etagOf(current) !== edit.etag) throw new ApiError(409, 'The file changed since you opened it. Reload it and apply your edit again.')

      let next: string
      try {
        next = applyEdit(current, edit.fields, edit.body)
      } catch (error) {
        throw new ApiError(422, error instanceof Error ? error.message : 'Edit failed')
      }
      if (next.length > MAX_FILE_CHARS) throw new ApiError(422, 'The file would be too large')

      const known = KINDS[kind].lintFile(name, current).errors
      const added = KINDS[kind].lintFile(name, next).errors.filter((e) => !known.includes(e))
      if (added.length > 0) throw new ApiError(422, `Not saved: ${added.join('; ')}`)

      if (kind === 'agent') {
        const known = delegateProblems(name, delegatesOf(current), readExisting(KINDS.agent, dirOf('agent')))
        const added = delegateProblems(name, delegatesOf(next), readExisting(KINDS.agent, dirOf('agent'))).filter((p) => !known.includes(p))
        if (added.length > 0) throw new ApiError(422, `Not saved: ${added.join('; ')}`)
        const graphProblems = [...newOrchestratorProblems(name, current, next), ...newSkillProblems(current, next)]
        if (graphProblems.length > 0) throw new ApiError(422, `Not saved: ${graphProblems.join('; ')}`)
      }

      const before = riskOf(kind, current)
      const granted = [...riskOf(kind, next).filter((risk) => !before.includes(risk)), ...(kind === 'agent' ? unblockedRisks(current, next) : [])]
      if (granted.length > 0 && !edit.confirmRisky) {
        throw new ApiError(422, `Needs confirmation: this edit grants ${granted.join(', ')}`)
      }

      checkedWrite(kind, name, next, true)
      return detail(kind, name)
    },

    async create(kind, spec) {
      if (!KIND_NAMES.includes(kind)) throw new ApiError(404, 'Not found')
      if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) throw new ApiError(400, 'Body must be a JSON object')
      const input = panelSpec(kind, spec as Record<string, unknown>)

      const result = KINDS[kind].validate(input)
      if (!result.ok) throw new ApiError(422, result.errors.join('; '))
      const { name } = result.value
      const existing = KINDS[kind].names(dirOf(kind))
      if (existing.includes(name)) throw new ApiError(409, `"${name}" already exists`)

      const report = KINDS[kind].lint(result.value as never, { allowRiskyTools: false, existingNames: existing, existing: readExisting(KINDS[kind], dirOf(kind)) })
      if (report.errors.length > 0) throw new ApiError(422, report.errors.join('; '))

      checkedWrite(kind, name, KINDS[kind].render(result.value as never), false)
      return detail(kind, name)
    },

    existing: (kind) => (KIND_NAMES.includes(kind) ? readExisting(KINDS[kind], dirOf(kind)) : []),

    read: (kind, name) => fs.readFileSync(locate(kind, name).file, 'utf8'),

    async createFromText(kind, name, content, { confirmRisky }) {
      if (!KIND_NAMES.includes(kind)) throw new ApiError(404, 'Not found')
      const existing = KINDS[kind].names(dirOf(kind))
      if (existing.includes(name)) throw new ApiError(409, `"${name}" already exists`)
      if (content.length > MAX_FILE_CHARS) throw new ApiError(422, 'The file would be too large')

      const errors = KINDS[kind].lintFile(name, content).errors
      if (errors.length > 0) throw new ApiError(422, `Not saved: ${errors.join('; ')}`)
      const risky = riskOf(kind, content)
      if (risky.length > 0 && !confirmRisky) throw new ApiError(422, `Needs confirmation: this copy grants ${risky.join(', ')}`)

      checkedWrite(kind, name, content, false)
      return detail(kind, name)
    },

    async diff(kind, name) {
      const { file } = locate(kind, name)
      return git.diff(file).catch(() => '')
    },
  }
}
