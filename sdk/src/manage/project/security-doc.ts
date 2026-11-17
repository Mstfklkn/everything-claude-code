import fs from 'node:fs'
import path from 'node:path'

const MAX_BYTES = 100_000

export interface SecurityDoc {
  /** Absent when the repository has no SECURITY.md. */
  readonly content?: string
}

/**
 * Reads SECURITY.md from the project root, read-only: only a regular file of a sane size. The file is opened once,
 * without following a symlink, and checked through that descriptor, so it cannot be swapped between check and read.
 */
export function readSecurityDoc(root: string): SecurityDoc {
  try {
    const fd = fs.openSync(path.join(root, 'SECURITY.md'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      if (!fs.fstatSync(fd).isFile()) return {}
      const buffer = Buffer.alloc(MAX_BYTES + 1)
      const length = fs.readSync(fd, buffer, 0, buffer.length, 0)
      return length > MAX_BYTES ? {} : { content: buffer.toString('utf8', 0, length) }
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return {}
  }
}
