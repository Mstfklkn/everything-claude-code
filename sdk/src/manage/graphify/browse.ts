import fs from 'node:fs'
import path from 'node:path'

import { ApiError } from '../../server/errors.ts'
import { resolveSource } from './paths.ts'

const MAX_ENTRIES = 500
const hiddenOrForbidden = (name: string): boolean => name.startsWith('.') || name.toLowerCase() === 'node_modules'

export interface BrowseEntry {
  readonly name: string
  /** Repository-relative path with "/" separators. */
  readonly path: string
  /** The folder holds at least one folder that can be shown. */
  readonly hasChildren: boolean
  /** The folder is allowed already, or lies below an allowed one. */
  readonly allowed: boolean
}

export interface BrowseResult {
  /** Repository-relative path of the folder shown; "" is the repository itself. */
  readonly path: string
  /** The folder above, or null at the repository. */
  readonly parent: string | null
  readonly entries: readonly BrowseEntry[]
  /** More folders exist than were listed. */
  readonly truncated: boolean
}

const slashed = (value: string): string => value.split(path.sep).join('/')

/** The folder inside the repository as a real path, or undefined if it is refused (outside, .git, node_modules, not a folder). */
function resolveChild(repoRoot: string, relative: string): string | undefined {
  try {
    return resolveSource(repoRoot, relative)
  } catch {
    return undefined
  }
}

function visibleFolders(repoRoot: string, root: string, dir: string): readonly { readonly name: string; readonly path: string }[] {
  const base = slashed(path.relative(root, dir))
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !hiddenOrForbidden(entry.name))
    .flatMap((entry) => {
      const real = resolveChild(repoRoot, base === '' ? entry.name : `${base}/${entry.name}`)
      return real === undefined ? [] : [{ name: entry.name, path: slashed(path.relative(root, real)) }]
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Lists the folders of one folder of the repository. Every path goes through the same checks as an allowed folder. */
export function browseFolder(repoRoot: string, raw: string, covers: (relative: string) => boolean): BrowseResult {
  const root = fs.realpathSync.native(repoRoot)
  // A hidden folder (.github, .claude) is never listed, so it cannot be opened by naming it either.
  if (raw.split(/[\\/]/).some((part) => part.startsWith('.') && part !== '.' && part !== '')) throw new ApiError(400, '"path" gizli bir klasör içeremez')
  const dir = raw.trim() === '' ? root : resolveSource(repoRoot, raw)
  const relative = slashed(path.relative(root, dir))
  const all = visibleFolders(repoRoot, root, dir)
  const entries = all.slice(0, MAX_ENTRIES).map((entry) => ({
    name: entry.name,
    path: entry.path,
    hasChildren: visibleFolders(repoRoot, root, path.join(root, entry.path)).length > 0,
    allowed: covers(entry.path),
  }))
  return {
    path: relative,
    parent: relative === '' ? null : slashed(path.dirname(relative)).replace(/^\.$/, ''),
    entries,
    truncated: all.length > MAX_ENTRIES,
  }
}
