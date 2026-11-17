import fs from 'node:fs'

import { splitFrontmatter } from '../subagents/load-md.ts'
import type { Kind } from './kinds.ts'
import type { Described } from './similarity.ts'

/** Name and description of every item already in `dir`. Unreadable files are listed without a description. */
export function readExisting(kind: Kind, dir: string): readonly Described[] {
  return kind.names(dir).map((name) => {
    try {
      const { meta } = splitFrontmatter(fs.readFileSync(kind.filePath(dir, name), 'utf8'))
      const delegates = (meta.delegates ?? '').split(',').map((d) => d.trim()).filter(Boolean)
      return { name, description: meta.description ?? '', ...(delegates.length > 0 && { delegates }) }
    } catch {
      return { name, description: '' }
    }
  })
}

const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/

/** The text of an existing item, or undefined when it does not exist. Names that could leave the directory count as missing. */
export function readItemText(kind: Kind, dir: string, name: string): string | undefined {
  const file = kind.filePath(dir, name)
  return SAFE_NAME.test(name) && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
}

/** Frontmatter key/value pairs, or none for a file without frontmatter (valid for commands). */
export function tryMeta(text: string): Record<string, string> {
  try {
    return splitFrontmatter(text).meta
  } catch {
    return {}
  }
}
