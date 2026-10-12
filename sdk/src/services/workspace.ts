import fs from 'node:fs'
import path from 'node:path'

import { checkWriteTarget } from '../hooks/path-guard.ts'
import type { FileLocks } from './file-locks.ts'

/** Longest file an agent may write, in characters. */
export const MAX_FILE_CHARS = 200_000

export interface FileChange {
  /** Relative to the repository, with `/`. */
  readonly path: string
  readonly agent: string
  readonly kind: 'edit' | 'write'
  readonly at: number
}

/** Added to the prompt of a run that may change files. */
export const FILES_PROMPT =
  '\n\nYou may change files, but only with file_edit and file_write; they check that no other agent holds the file. ' +
  'Read a file right before you edit it and edit exactly what you read. If a file is held by someone else, leave a note on the board and work on something else. ' +
  'Call file_release on a file as soon as you are done with it. Never claim more files than you need.'

/** What one run may do to files: only under its own name, only after claiming the file. */
export interface FileAccess {
  claim(path: string): string
  edit(path: string, oldText: string, newText: string, replaceAll?: boolean): string
  write(path: string, content: string): string
  release(path: string): string
}

export interface Workspace {
  access(owner: string): FileAccess
  /** Every change made so far, oldest first. */
  changes(): readonly FileChange[]
}

export interface WorkspaceDeps {
  readonly root: string
  readonly locks: FileLocks
  readonly now?: () => number
  readonly onChange?: (change: FileChange) => void
}

/** A refusal the agent can read and act on. */
export class WorkspaceError extends Error {}

interface Target {
  readonly absolute: string
  readonly relative: string
  readonly key: string
}

function resolveTarget(root: string, raw: string): Target {
  const reason = checkWriteTarget(root, raw)
  if (reason) throw new WorkspaceError(reason)
  const realRoot = fs.realpathSync(root)
  const absolute = path.resolve(realRoot, raw)
  const existing = lstatOrUndefined(absolute)
  if (existing?.isSymbolicLink()) throw new WorkspaceError(`Not a regular file (a link): ${raw}`)
  if (existing?.isDirectory()) throw new WorkspaceError(`Not a file (a folder): ${raw}`)
  const relative = path.relative(realRoot, absolute).split(path.sep).join('/')
  return { absolute, relative, key: relative.normalize('NFKC').toLowerCase() }
}

function lstatOrUndefined(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file)
  } catch {
    return undefined
  }
}

function replaceOnce(text: string, oldText: string, newText: string, replaceAll: boolean, shown: string): string {
  if (oldText === '') throw new WorkspaceError('The text to replace must not be empty')
  const parts = text.split(oldText)
  const count = parts.length - 1
  if (count === 0) throw new WorkspaceError(`Text not found in ${shown}; read the file again, it may have changed`)
  if (count > 1 && !replaceAll) throw new WorkspaceError(`The text occurs ${count} times in ${shown}; add more context to make it unique, or ask to replace all`)
  return parts.join(newText)
}

/** Writes a file in one step, so a reader never sees half of it. */
function saveAtomically(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, content)
  fs.renameSync(temporary, file)
}

export function createWorkspace(deps: WorkspaceDeps): Workspace {
  const { root, locks } = deps
  const now = deps.now ?? Date.now
  // Bookkeeping only: replaced, never edited.
  let log: readonly FileChange[] = []

  const record = (change: FileChange): void => {
    log = [...log, change]
    deps.onChange?.(change)
  }

  return {
    changes: () => log,
    access(owner) {
      const claimed = (target: Target): void => {
        const result = locks.claim(target.key, owner)
        if (!result.ok) throw new WorkspaceError(`${target.relative} is being changed by ${result.holder}; leave a note on the board and work on something else until they release it`)
      }
      const checkSize = (content: string): void => {
        if (content.length > MAX_FILE_CHARS) throw new WorkspaceError(`A file may have at most ${MAX_FILE_CHARS} characters`)
      }

      return {
        claim(raw) {
          const target = resolveTarget(root, raw)
          claimed(target)
          return `You hold ${target.relative}`
        },
        edit(raw, oldText, newText, replaceAll = false) {
          const target = resolveTarget(root, raw)
          claimed(target)
          if (lstatOrUndefined(target.absolute) === undefined) throw new WorkspaceError(`No such file: ${target.relative}`)
          const next = replaceOnce(fs.readFileSync(target.absolute, 'utf8'), oldText, newText, replaceAll, target.relative)
          checkSize(next)
          saveAtomically(target.absolute, next)
          record({ path: target.relative, agent: owner, kind: 'edit', at: now() })
          return `Edited ${target.relative}`
        },
        write(raw, content) {
          const target = resolveTarget(root, raw)
          claimed(target)
          checkSize(content)
          saveAtomically(target.absolute, content)
          record({ path: target.relative, agent: owner, kind: 'write', at: now() })
          return `Wrote ${target.relative}`
        },
        release(raw) {
          const target = resolveTarget(root, raw)
          return locks.release(target.key, owner) ? `Released ${target.relative}` : `You did not hold ${target.relative}`
        },
      }
    },
  }
}
