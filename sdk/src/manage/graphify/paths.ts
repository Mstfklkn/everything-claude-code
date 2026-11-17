import fs from 'node:fs'
import path from 'node:path'

import { ApiError } from '../../server/errors.ts'

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
export const GRAPH_ID = /^(?<kind>out|ornek)-(?<name>[a-z0-9][a-z0-9-]{0,40})$/
const OUT_PREFIX = 'graphify-out-'
const FORBIDDEN_PARTS = new Set(['.git', 'node_modules'])

export interface CatalogEntry {
  readonly id: string
  readonly label: string
  /** `generated`: made from this panel or by hand under graphify-out-*; `example`: bundled with Graphify. */
  readonly kind: 'generated' | 'example'
  readonly hasReport: boolean
  readonly updatedAt: number
}

const isFile = (file: string): boolean => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true

/** True when `target` really lives under `home` once links are followed (a link pointing out of it is refused). */
export function isInside(home: string, target: string): boolean {
  try {
    const root = fs.realpathSync(home)
    const real = fs.realpathSync(target)
    return real === root || real.startsWith(root + path.sep)
  } catch {
    return false
  }
}

function dirNames(dir: string): readonly string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

/**
 * A regular file of exactly this folder: neither the folder nor the file is a link, the file has one name (no hard
 * link) and its real path is the folder's real path plus the name, so a link cannot lead to another place under `home`.
 */
export function ownFile(home: string, folder: string, name: string): string | undefined {
  const file = path.join(folder, name)
  try {
    if (!fs.lstatSync(folder).isDirectory()) return undefined
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.nlink !== 1) return undefined
    const realFolder = fs.realpathSync(folder)
    return fs.realpathSync(file) === path.join(realFolder, name) && isInside(home, file) ? file : undefined
  } catch {
    return undefined
  }
}

/** Folder that holds one catalog graph. The id is checked against a strict pattern before it becomes part of a path. */
export function graphFolder(home: string, id: string): string | undefined {
  const match = GRAPH_ID.exec(id)?.groups
  if (!match) return undefined
  const folder = match.kind === 'out' ? path.join(home, `${OUT_PREFIX}${match.name}`) : path.join(home, 'graphify', 'worked', match.name)
  return ownFile(home, folder, 'graph.json') ? folder : undefined
}

function entryFor(home: string, id: string, label: string, kind: CatalogEntry['kind']): CatalogEntry | undefined {
  const folder = graphFolder(home, id)
  if (!folder) return undefined
  const graphFile = path.join(folder, 'graph.json')
  return { id, label, kind, hasReport: ownFile(home, folder, 'GRAPH_REPORT.md') !== undefined, updatedAt: fs.statSync(graphFile).mtimeMs }
}

export function listCatalog(home: string): readonly CatalogEntry[] {
  const generated = fs.existsSync(home) ? dirNames(home).filter((name) => name.startsWith(OUT_PREFIX)).map((name) => name.slice(OUT_PREFIX.length)) : []
  const examplesDir = path.join(home, 'graphify', 'worked')
  const examples = fs.existsSync(examplesDir) ? dirNames(examplesDir) : []
  return [
    ...generated.map((name) => entryFor(home, `out-${name}`, name, 'generated')),
    ...examples.map((name) => entryFor(home, `ornek-${name}`, name, 'example')),
  ].filter((entry): entry is CatalogEntry => entry !== undefined)
}

export function outputFolder(home: string, rawName: unknown): { readonly name: string; readonly dir: string } {
  if (typeof rawName !== 'string' || !NAME.test(rawName)) throw new ApiError(400, '"name" küçük harf, rakam ve tire içermeli (en çok 41 karakter)')
  return { name: rawName, dir: path.join(home, `${OUT_PREFIX}${rawName}`) }
}

// Case-folded: on a case-insensitive disk ".GIT" is the same folder as ".git".
const isForbidden = (part: string): boolean => FORBIDDEN_PARTS.has(part.toLowerCase())

function realOrUndefined(target: string): string | undefined {
  try {
    return fs.realpathSync.native(target)
  } catch {
    return undefined
  }
}

/** A folder inside the repository to analyse. Anything else (absolute, "..", links out, .git, node_modules) is refused. */
export function resolveSource(repoRoot: string, raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.includes('\0') || path.isAbsolute(raw)) throw new ApiError(400, '"source" depo içinde bir klasör yolu olmalı (ör. sdk/src)')
  const parts = raw.split(/[\\/]/).filter((part) => part !== '' && part !== '.')
  if (parts.includes('..') || parts.some(isForbidden)) throw new ApiError(400, '"source" bu klasörü içeremez')
  const root = fs.realpathSync.native(repoRoot)
  const real = realOrUndefined(path.join(root, ...parts))
  if (!real || (real !== root && !real.startsWith(root + path.sep))) throw new ApiError(400, '"source" depo içinde var olan bir klasör olmalı')
  if (!fs.statSync(real).isDirectory()) throw new ApiError(400, '"source" bir klasör olmalı')
  if (real.slice(root.length).split(path.sep).some(isForbidden)) throw new ApiError(400, '"source" bu klasörü içeremez')
  return real
}
