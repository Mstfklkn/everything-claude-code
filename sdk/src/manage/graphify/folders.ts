import fs from 'node:fs'
import path from 'node:path'

import { ApiError } from '../../server/errors.ts'
import { resolveSource } from './paths.ts'

const MAX_FOLDERS = 50
const HIDDEN_OR_FORBIDDEN = (name: string): boolean => name.startsWith('.') || name.toLowerCase() === 'node_modules'

export interface FolderStore {
  /** The folders Graphify may analyse, relative to the repository with "/" separators. */
  list(): readonly string[]
  /** Top-level folders of the repository that are not allowed yet, to pick from. */
  suggestions(): readonly string[]
  /** True when a (relative) source is one of the allowed folders or lies below one. */
  covers(relative: string): boolean
  /** Checks every entry, replaces the saved list and returns it. Nothing changes if any entry is refused. */
  save(raw: unknown): readonly string[]
}

export interface FolderStoreOptions {
  readonly repoRoot: string
  /** Where the list is saved (JSON). */
  readonly file: string
  /** Used until a list was saved, and when the file is unreadable. Folders that do not exist are left out. */
  readonly defaults: readonly string[]
}

/** The repository-relative form of a source folder, or a 400. The whole repository is too broad to allow. */
function relativeFolder(repoRoot: string, raw: unknown): string {
  const real = resolveSource(repoRoot, raw)
  const relative = path.relative(fs.realpathSync.native(repoRoot), real).split(path.sep).join('/')
  if (relative === '') throw new ApiError(400, 'Deponun tamamı izin verilemez; bir alt klasör seçin')
  return relative
}

function tryRelative(repoRoot: string, raw: unknown): string | undefined {
  try {
    return relativeFolder(repoRoot, raw)
  } catch {
    return undefined
  }
}

const unique = (items: readonly string[]): readonly string[] => [...new Set(items)]

function readSaved(file: string): readonly unknown[] | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const folders = typeof parsed === 'object' && parsed !== null ? (parsed as { folders?: unknown }).folders : undefined
    return Array.isArray(folders) ? folders : undefined
  } catch {
    return undefined
  }
}

/** The allowed source folders, saved as a small JSON file. Every read re-checks the entries against the disk. */
export function createFolderStore(options: FolderStoreOptions): FolderStore {
  const { repoRoot, file, defaults } = options
  const valid = (entries: readonly unknown[]): readonly string[] =>
    unique(entries.flatMap((entry) => {
      const relative = tryRelative(repoRoot, entry)
      return relative === undefined ? [] : [relative]
    }))

  const list = (): readonly string[] => valid(readSaved(file) ?? defaults)

  return {
    list,
    suggestions() {
      const allowed = new Set(list())
      return fs.readdirSync(repoRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !HIDDEN_OR_FORBIDDEN(entry.name) && !allowed.has(entry.name))
        .map((entry) => entry.name)
        .sort()
    },
    covers: (relative) => list().some((folder) => relative === folder || relative.startsWith(`${folder}/`)),
    save(raw) {
      if (!Array.isArray(raw)) throw new ApiError(400, '"folders" bir dizi olmalı')
      if (raw.length > MAX_FOLDERS) throw new ApiError(400, `En çok ${MAX_FOLDERS} klasör seçilebilir`)
      const folders = unique(raw.map((entry) => relativeFolder(repoRoot, entry)))
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const temporary = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify({ folders }, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temporary, file)
      return folders
    },
  }
}
