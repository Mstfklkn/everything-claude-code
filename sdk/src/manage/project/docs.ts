import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { newSecrets } from '../../generator/lint.ts'
import { ApiError } from '../../server/errors.ts'
import type { GitInfo, GitState } from '../git-info.ts'
import type { ProjectPaths } from './paths.ts'

export type DocGroup = 'rules' | 'contexts'
export const DOC_GROUPS: readonly DocGroup[] = ['rules', 'contexts']

export interface DocSummary {
  readonly name: string
  /** The first heading of the file, or its name. */
  readonly title: string
}

export interface DocDetail extends DocSummary {
  readonly content: string
  readonly etag: string
  readonly state: GitState
}

export interface DocStore {
  list(group: DocGroup): readonly DocSummary[]
  get(group: DocGroup, name: string): Promise<DocDetail>
  /** Replaces the whole file. Needs the etag of the version the caller saw. */
  save(group: DocGroup, name: string, request: unknown): Promise<DocDetail>
  diff(group: DocGroup, name: string): Promise<string>
}

const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/
const MAX_CHARS = 100_000
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/

const etagOf = (content: string): string => createHash('sha256').update(content).digest('hex').slice(0, 16)
const titleOf = (name: string, content: string): string => /^#\s+(.+)$/m.exec(content)?.[1].trim() ?? name

/** Reads and edits the Markdown files of rules/ and contexts/. Only existing, regular, non-symlink files with safe names. */
export function createDocStore(paths: ProjectPaths, git: GitInfo): DocStore {
  const dirOf = (group: DocGroup): string => (group === 'rules' ? paths.rulesDir : paths.contextsDir)

  const isRegular = (file: string): boolean => {
    try {
      return fs.lstatSync(file).isFile()
    } catch {
      return false
    }
  }
  const names = (group: DocGroup): string[] =>
    fs.existsSync(dirOf(group))
      ? fs.readdirSync(dirOf(group)).filter((f) => f.endsWith('.md') && SAFE_NAME.test(f.slice(0, -3)) && isRegular(path.join(dirOf(group), f))).map((f) => f.slice(0, -3)).sort()
      : []

  function locate(group: DocGroup, name: string): string {
    if (!DOC_GROUPS.includes(group) || typeof name !== 'string' || !names(group).includes(name)) throw new ApiError(404, 'Not found')
    return path.join(dirOf(group), `${name}.md`)
  }

  async function detail(group: DocGroup, name: string): Promise<DocDetail> {
    const file = locate(group, name)
    const content = fs.readFileSync(file, 'utf8')
    return { name, title: titleOf(name, content), content, etag: etagOf(content), state: await git.status(file).catch(() => 'unknown' as const) }
  }

  function problemsWith(before: string, content: unknown): string | undefined {
    if (typeof content !== 'string') return undefined
    if (content.trim() === '') return 'An empty file is not saved'
    if (content.length > MAX_CHARS) return `The file may have at most ${MAX_CHARS} characters`
    if (CONTROL.test(content.replace(/\r\n/g, '\n'))) return 'The file contains control characters'
    if (newSecrets(before, content)) return 'Possible secret found in the new text; remove it'
    return undefined
  }

  return {
    list: (group) => names(group).map((name) => ({ name, title: titleOf(name, fs.readFileSync(path.join(dirOf(group), `${name}.md`), 'utf8')) })),

    get: detail,

    async save(group, name, request) {
      const file = locate(group, name)
      const { etag, content } = (typeof request === 'object' && request !== null ? request : {}) as { etag?: unknown; content?: unknown }
      if (typeof etag !== 'string' || typeof content !== 'string') throw new ApiError(400, '"etag" and "content" are required strings')

      const current = fs.readFileSync(file, 'utf8')
      if (etagOf(current) !== etag) throw new ApiError(409, 'The file changed since you opened it. Reload it and apply your edit again.')
      const problem = problemsWith(current, content)
      if (problem) throw new ApiError(422, `Not saved: ${problem}`)

      const temp = path.join(dirOf(group), `.${name}.${process.pid}.tmp`)
      try {
        fs.writeFileSync(temp, content, { flag: 'wx' })
        fs.renameSync(temp, file)
      } finally {
        fs.rmSync(temp, { force: true })
      }
      return detail(group, name)
    },

    diff: async (group, name) => git.diff(locate(group, name)).catch(() => ''),
  }
}
