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

/**
 * Writes `<dir>/<name>.md` and returns its path. Refuses unsafe names, symlinked
 * targets and (without `force`) existing files; replacement is atomic.
 */
export function writeAgentFile({ dir, name, content, force }: WriteOptions): string {
  if (!SAFE_NAME.test(name)) throw new Error(`Invalid agent name: ${JSON.stringify(name)}`)
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Agents directory not found: ${dir}`)

  const target = path.join(dir, `${name}.md`)
  const kind = existingKind(target)
  if (kind === 'symlink') throw new Error(`Refusing to write through a symlink: ${target}`)
  if (kind === 'file' && !force) throw new Error(`An agent named "${name}" already exists: ${target}`)

  if (kind === 'none') {
    fs.writeFileSync(target, content, { flag: 'wx' })
    return target
  }

  const temp = path.join(dir, `.${name}.md.${process.pid}.tmp`)
  try {
    fs.writeFileSync(temp, content, { flag: 'wx' })
    fs.renameSync(temp, target)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return target
}
