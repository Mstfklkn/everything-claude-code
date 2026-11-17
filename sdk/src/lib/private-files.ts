import { randomBytes } from 'node:crypto'
import fs from 'node:fs'

/** A plain folder only the owner may open. A link in its place is refused; an older folder with open permissions is closed down. */
export function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`not a plain folder: ${dir}`)
  if ((stat.mode & 0o077) !== 0) fs.chmodSync(dir, 0o700)
}

/** Appends to a file only the owner may read. O_NOFOLLOW: a link planted at the name is refused instead of followed. */
export function appendPrivate(file: string, text: string): void {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600)
  try {
    if ((fs.fstatSync(fd).mode & 0o077) !== 0) fs.fchmodSync(fd, 0o600)
    fs.writeSync(fd, text)
  } finally {
    fs.closeSync(fd)
  }
}

/** Replaces a file in one step: written next to it, then renamed over it, so a reader never sees half of it. Mode 600. */
export function writePrivateAtomic(file: string, text: string): void {
  // A name nobody can guess, created only if it is new and never through a link.
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
    try {
      fs.writeSync(fd, text)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

const MAX_PLAIN_BYTES = 16 * 1024 * 1024

/** The text of a plain file (not a link, a pipe or a device, and not larger than `maxBytes`), or undefined. */
export function readPlain(file: string, maxBytes: number = MAX_PLAIN_BYTES): string | undefined {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    try {
      const info = fs.fstatSync(fd)
      if (!info.isFile() || info.size > maxBytes) return undefined
      return fs.readFileSync(fd, 'utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return undefined
  }
}
