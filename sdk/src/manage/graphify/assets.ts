import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import type { Asset } from '../static.ts'

const URL_PREFIX = '/graphify-web'

/** SHA-256 of each served file, by its path below the view's `ui/` folder (for example "js/graph-web.js"). */
export type Pins = Readonly<Record<string, string>>

export interface WebStatus {
  /** The files to serve. Empty when the folder is missing or anything in it is not what was reviewed. */
  readonly assets: readonly Asset[]
  readonly available: boolean
  /** Why nothing is served, in words for the person (never file contents). */
  readonly problem?: string
}

const sha256 = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

interface Servable {
  readonly rel: string
  readonly file: string
  readonly type: string
}

/** Scripts of the folder that only the standalone page uses: not served, so the panel carries no code it does not run. */
const STANDALONE_ONLY = ['main.js', 'api.js']

/** The files the panel would serve from the view: its scripts (not the standalone page's own) and app.css. */
function servable(webDir: string): readonly Servable[] | undefined {
  const jsDir = path.join(webDir, 'ui', 'js')
  const css = path.join(webDir, 'ui', 'css', 'app.css')
  if (!fs.existsSync(jsDir) || !fs.existsSync(css)) return undefined
  const scripts = fs.readdirSync(jsDir).filter((name) => name.endsWith('.js') && !STANDALONE_ONLY.includes(name)).sort()
  return [
    ...scripts.map((name) => ({ rel: `js/${name}`, file: path.join(jsDir, name), type: 'text/javascript; charset=utf-8' })),
    { rel: 'css/app.css', file: css, type: 'text/css; charset=utf-8' },
  ]
}

/** The pins of the files that are there now. Written by `npm run sdk:graphify-pin` after someone has read what changed. */
export function computePins(webDir: string): Pins {
  return Object.fromEntries((servable(webDir) ?? []).map((entry) => [entry.rel, sha256(entry.file)]))
}

/** The pins file, or undefined when it is missing or unreadable (then nothing is served). */
export function loadPins(file: string): Pins | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const entries = Object.entries(parsed as Record<string, unknown>)
    return entries.every(([, value]) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)) ? (parsed as Pins) : undefined
  } catch {
    return undefined
  }
}

/**
 * The Graphify view is served straight from the standalone graphify-web folder (one copy, not two): its scripts and
 * app.css, but not the standalone page. Its scripts run on the panel's own origin, so they are served only when every
 * file is exactly what was pinned: a changed file, a new script or a missing one means nothing is served at all (a mix
 * of old and new files would be worse), and the page says why.
 */
export function graphifyWebAssets(webDir: string, pins: Pins | undefined): WebStatus {
  const found = servable(webDir)
  if (!found) return { assets: [], available: false, problem: 'graphify-web klasörü bulunamadı' }
  if (!pins) return { assets: [], available: false, problem: 'sabitleme dosyası (web-pins.json) yok ya da okunamıyor' }
  const changed = found.filter((entry) => pins[entry.rel] !== sha256(entry.file)).map((entry) => entry.rel)
  const missing = Object.keys(pins).filter((rel) => !found.some((entry) => entry.rel === rel))
  const problems = [...changed.map((rel) => `${rel} değişmiş ya da yeni`), ...missing.map((rel) => `${rel} eksik`)]
  if (problems.length > 0) return { assets: [], available: false, problem: problems.join(', ') }
  return { available: true, assets: found.map((entry) => ({ url: `${URL_PREFIX}/${entry.rel}`, file: entry.file, type: entry.type })) }
}
