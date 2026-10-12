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
  const temporary = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temporary, text, { mode: 0o600, flag: 'w' })
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

/** The text of a plain file (not a link), or undefined. */
export function readPlain(file: string): string | undefined {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      return fs.readFileSync(fd, 'utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return undefined
  }
}
