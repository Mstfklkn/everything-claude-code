import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { z } from 'zod'

import { MAX_TASKS } from './plan.ts'
import type { Team, TeamRun } from './types.ts'

export const MAX_MEMBERS = 8

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const TeamSchema = z.object({
  name: z.string().regex(NAME),
  description: z.string().trim().min(1).max(500),
  leader: z.string().regex(NAME),
  members: z.array(z.string().regex(NAME)).min(1).max(MAX_MEMBERS),
})

const TaskStateSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
  title: z.string(),
  agent: z.string(),
  instructions: z.string(),
  dependsOn: z.array(z.string()),
  status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
  attempts: z.number().int().min(0),
  runId: z.string().optional(),
  output: z.string().optional(),
  error: z.string().optional(),
})

const TeamRunSchema = z.object({
  id: z.string().regex(RUN_ID),
  team: z.string(),
  goal: z.string(),
  status: z.enum(['planning', 'planned', 'running', 'done', 'failed', 'cancelled']),
  createdAt: z.number(),
  updatedAt: z.number(),
  summary: z.string().optional(),
  tasks: z.array(TaskStateSchema).max(MAX_TASKS),
  report: z.string().optional(),
  error: z.string().optional(),
})

export interface TeamStoreOptions {
  /** Team definitions, one `<name>.json` each. Meant to be committed. */
  readonly teamsDir: string
  /** Saved runs, one `<id>.json` each. */
  readonly runsDir: string
}

export interface TeamStore {
  /** Throws for an invalid team, and for an existing one unless `force`. */
  saveTeam(team: Team, options: { readonly force: boolean }): Team
  getTeam(name: string): Team | undefined
  /** Valid teams only, by name. */
  listTeams(): readonly Team[]
  saveRun(run: TeamRun): void
  /** Marks a run as being executed by this process. Throws if it already is; call the result to release. */
  claimRun(id: string): () => void
  getRun(id: string): TeamRun | undefined
  /** Most recently updated first. */
  listRuns(): readonly TeamRun[]
}

function assertValidTeam(input: Team): Team {
  const parsed = TeamSchema.safeParse(input)
  if (!parsed.success) throw new Error(`Invalid team: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const team = parsed.data
  if (new Set(team.members).size !== team.members.length) throw new Error('Invalid team: duplicate members')
  if (team.members.includes(team.leader)) throw new Error('Invalid team: the leader cannot also be a member')
  return team
}

function entryKind(target: string): 'none' | 'symlink' | 'file' {
  try {
    return fs.lstatSync(target).isSymbolicLink() ? 'symlink' : 'file'
  } catch {
    return 'none'
  }
}

/** Atomic replace; refuses to follow a symlink. `create` makes the write fail if the file exists. */
function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error(`Refusing to use a symlinked directory: ${dir}`)
}

function writeJson(dir: string, fileName: string, value: unknown, create: boolean): void {
  ensurePrivateDir(dir)
  const target = path.join(dir, fileName)
  const kind = entryKind(target)
  if (kind === 'symlink') throw new Error(`Refusing to write through a symlink: ${target}`)
  if (kind === 'file' && create) throw new Error(`"${fileName}" already exists: ${target}`)

  const temp = path.join(dir, `.${fileName}.${randomUUID()}.tmp`) // unique, so a leftover is never someone else's file
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    fs.renameSync(temp, target)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

function readJson(dir: string, fileName: string): unknown {
  const target = path.join(dir, fileName)
  if (entryKind(target) !== 'file') return undefined
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'))
  } catch {
    return undefined
  }
}

function jsonNames(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.')).map((file) => file.slice(0, -5)).sort()
}


export function createTeamStore({ teamsDir, runsDir }: TeamStoreOptions): TeamStore {
  const getTeam = (name: string): Team | undefined => {
    if (!NAME.test(name)) return undefined
    const parsed = TeamSchema.safeParse(readJson(teamsDir, `${name}.json`))
    return parsed.success && parsed.data.name === name ? parsed.data : undefined
  }
  const getRun = (id: string): TeamRun | undefined => {
    if (!RUN_ID.test(id)) return undefined
    const parsed = TeamRunSchema.safeParse(readJson(runsDir, `${id}.json`))
    return parsed.success && parsed.data.id === id ? parsed.data : undefined
  }

  return {
    saveTeam(input, { force }) {
      const team = assertValidTeam(input)
      writeJson(teamsDir, `${team.name}.json`, team, !force)
      return team
    },
    getTeam,
    listTeams: () => jsonNames(teamsDir).flatMap((name) => getTeam(name) ?? []),
    saveRun(run) {
      if (!RUN_ID.test(run.id)) throw new Error(`Invalid run id: ${JSON.stringify(run.id)}`)
      writeJson(runsDir, `${run.id}.json`, run, false)
    },
    claimRun(id) {
      if (!RUN_ID.test(id)) throw new Error(`Invalid run id: ${JSON.stringify(id)}`)
      ensurePrivateDir(runsDir)
      const lock = path.join(runsDir, `.${id}.lock`)
      try {
        fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`Run ${id} is already being executed (remove ${lock} if it is stale)`)
        throw error
      }
      return () => fs.rmSync(lock, { force: true })
    },
    getRun,
    listRuns: () => jsonNames(runsDir).flatMap((id) => getRun(id) ?? []).sort((a, b) => b.updatedAt - a.updatedAt),
  }
}
