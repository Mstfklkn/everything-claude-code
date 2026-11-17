import fs from 'node:fs'
import path from 'node:path'

export interface WriteOptions {
  readonly dir: string
  readonly name: string
  readonly content: string
  /** Replace an existing file. Without it an existing file is never touched. */
  readonly force: boolean
}

// Defence in depth: the spec validator already enforces a stricter pattern.
const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/

function existingKind(target: string): 'none' | 'symlink' | 'file' {
  try {
    return fs.lstatSync(target).isSymbolicLink() ? 'symlink' : 'file'
  } catch {
    return 'none'
  }
}

interface FileTarget {
  readonly dir: string
  readonly fileName: string
  readonly name: string
  readonly content: string
  readonly force: boolean
}

function assertDirectory(dir: string): void {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Directory not found: ${dir}`)
}

function assertSafeName(name: string): void {
  if (!SAFE_NAME.test(name)) throw new Error(`Invalid name: ${JSON.stringify(name)}`)
}

/** Writes one file into an existing directory with the safety rules shared by every kind. */
function writeFileSafely({ dir, fileName, name, content, force }: FileTarget): string {
  const target = path.join(dir, fileName)
  const kind = existingKind(target)
  if (kind === 'symlink') throw new Error(`Refusing to write through a symlink: ${target}`)
  if (kind === 'file' && !force) throw new Error(`"${name}" already exists: ${target}`)

  if (kind === 'none') {
    fs.writeFileSync(target, content, { flag: 'wx' })
    return target
  }

  const temp = path.join(dir, `.${fileName}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(temp, content, { flag: 'wx' })
    fs.renameSync(temp, target)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return target
}

/**
 * Writes `<dir>/<name>.md` (agents and commands) and returns its path. Refuses
 * unsafe names, symlinked targets and (without `force`) existing files;
 * replacement is atomic.
 */
export function writeAgentFile({ dir, name, content, force }: WriteOptions): string {
  assertSafeName(name)
  assertDirectory(dir)
  return writeFileSafely({ dir, fileName: `${name}.md`, name, content, force })
}

/** Writes `<dir>/<name>/SKILL.md`, creating the skill folder. Same safety rules as `writeAgentFile`. */
export function writeSkillFile({ dir, name, content, force }: WriteOptions): string {
  assertSafeName(name)
  assertDirectory(dir)

  const skillDir = path.join(dir, name)
  const kind = existingKind(skillDir)
  if (kind === 'symlink') throw new Error(`Refusing to write through a symlink: ${skillDir}`)
  if (kind === 'none') fs.mkdirSync(skillDir)

  return writeFileSafely({ dir: skillDir, fileName: 'SKILL.md', name, content, force })
}
