import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { checkWriteTarget, resolveReal } from '../hooks/path-guard.ts'
import type { FileLocks } from './file-locks.ts'

/** Longest file an agent may write, in characters. */
export const MAX_FILE_CHARS = 200_000
/** What one workspace (one batch) may do in all. */
export const MAX_FILES = 200
export const MAX_TOTAL_CHARS = 20_000_000
export const MAX_CHANGES = 300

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
  /** The folders this run may write in (the path guard checks every file tool call against them). */
  readonly writeDirs: readonly string[]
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
  /** The folders below the root that may be written. Nothing outside them, and none when empty. */
  readonly writeDirs: readonly string[]
  readonly locks: FileLocks
  readonly maxFiles?: number
  readonly maxTotalChars?: number
  readonly maxChanges?: number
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

/** One spelling per file on a case-insensitive disk: Unicode-folded the way APFS does it (ς and σ are one letter there). */
const foldKey = (relative: string): string => relative.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFKC')

function resolveTarget(root: string, writeDirs: readonly string[], raw: string): Target {
  const reason = checkWriteTarget(root, raw, writeDirs)
  if (reason) throw new WorkspaceError(reason)
  const realRoot = fs.realpathSync(root)
  const given = path.resolve(realRoot, raw)
  if (lstatOrUndefined(given)?.isSymbolicLink()) throw new WorkspaceError(`Not a regular file (a link): ${raw}`)
  // One resolved path for the check, the claim and the write, so a folder link cannot make them disagree.
  const absolute = resolveReal(given)
  if (lstatOrUndefined(absolute)?.isDirectory()) throw new WorkspaceError(`Not a file (a folder): ${raw}`)
  const relative = path.relative(realRoot, absolute).split(path.sep).join('/')
  return { absolute, relative, key: foldKey(relative) }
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
  if (text.length + count * (newText.length - oldText.length) > MAX_FILE_CHARS) throw new WorkspaceError(`A file may have at most ${MAX_FILE_CHARS} characters`)
  return parts.join(newText)
}

/** Reads a file an edit may change: a regular file of sensible size, never a pipe or a huge file. */
function readEditable(target: Target): string {
  const stat = lstatOrUndefined(target.absolute)
  if (stat === undefined) throw new WorkspaceError(`No such file: ${target.relative}`)
  if (!stat.isFile()) throw new WorkspaceError(`Not a regular file: ${target.relative}`)
  if (stat.size > MAX_FILE_CHARS * 4) throw new WorkspaceError(`${target.relative} is too large to edit`)
  return fs.readFileSync(target.absolute, 'utf8')
}

/**
 * Writes a file in one step, so a reader never sees half of it: into a new hidden file with an unpredictable name (never
 * through a link, never over another file), then renamed over the target with the target's own mode.
 */
function saveAtomically(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const mode = (lstatOrUndefined(file)?.mode ?? 0o644) & 0o777
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`)
  const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode)
  try {
    fs.writeSync(fd, content)
    fs.fsyncSync(fd)
  } catch (error) {
    fs.closeSync(fd)
    fs.rmSync(temporary, { force: true })
    throw error
  }
  fs.closeSync(fd)
  try {
    fs.fchmodSync(fs.openSync(temporary, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), mode)
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

export function createWorkspace(deps: WorkspaceDeps): Workspace {
  const { root, locks, writeDirs } = deps
  const now = deps.now ?? Date.now
  const maxFiles = deps.maxFiles ?? MAX_FILES
  const maxTotalChars = deps.maxTotalChars ?? MAX_TOTAL_CHARS
  const maxChanges = deps.maxChanges ?? MAX_CHANGES
  // Bookkeeping only: replaced, never edited.
  let log: readonly FileChange[] = []
  let touched: ReadonlySet<string> = new Set()
  let writtenChars = 0

  /** Refuses a change that would go past what one workspace may do in all. */
  const checkBudget = (key: string, chars: number): void => {
    if (log.length >= maxChanges) throw new WorkspaceError(`A workspace may make at most ${maxChanges} changes`)
    if (!touched.has(key) && touched.size >= maxFiles) throw new WorkspaceError(`A workspace may change at most ${maxFiles} files`)
    if (writtenChars + chars > maxTotalChars) throw new WorkspaceError(`A workspace may write at most ${maxTotalChars} characters in total`)
  }

  const record = (change: FileChange, key: string, chars: number): void => {
    touched = new Set([...touched, key])
    writtenChars += chars
    log = [...log, change]
    deps.onChange?.(change)
  }

  return {
    changes: () => log,
    access(owner) {
      const claimed = (target: Target): void => {
        const result = locks.claim(target.key, owner)
        if (!result.ok && result.tooMany) throw new WorkspaceError('You hold too many files; release some with file_release first')
        if (!result.ok) throw new WorkspaceError(`${target.relative} is being changed by ${result.holder}; leave a note on the board and work on something else until they release it`)
      }
      const checkSize = (content: string): void => {
        if (content.length > MAX_FILE_CHARS) throw new WorkspaceError(`A file may have at most ${MAX_FILE_CHARS} characters`)
      }

      return {
        writeDirs,
        claim(raw) {
          const target = resolveTarget(root, writeDirs, raw)
          claimed(target)
          return `You hold ${target.relative}`
        },
        edit(raw, oldText, newText, replaceAll = false) {
          const target = resolveTarget(root, writeDirs, raw)
          claimed(target)
          const next = replaceOnce(readEditable(target), oldText, newText, replaceAll, target.relative)
          checkSize(next)
          checkBudget(target.key, next.length)
          saveAtomically(target.absolute, next)
          record({ path: target.relative, agent: owner, kind: 'edit', at: now() }, target.key, next.length)
          return `Edited ${target.relative}`
        },
        write(raw, content) {
          const target = resolveTarget(root, writeDirs, raw)
          claimed(target)
          checkSize(content)
          checkBudget(target.key, content.length)
          saveAtomically(target.absolute, content)
          record({ path: target.relative, agent: owner, kind: 'write', at: now() }, target.key, content.length)
          return `Wrote ${target.relative}`
        },
        release(raw) {
          const target = resolveTarget(root, writeDirs, raw)
          return locks.release(target.key, owner) ? `Released ${target.relative}` : `You did not hold ${target.relative}`
        },
      }
    },
  }
}
