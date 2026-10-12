import { spawn as nodeSpawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import type { Spawn } from '../services/process-manager.ts'
import { redact } from '../services/redact.ts'
import { browseFolder, type BrowseResult } from './browse.ts'
import { createCommandTracker, type CommandActivity } from '../services/command-tracker.ts'
import type { FolderStore } from './folders.ts'
import { createGraphCache } from './graph-cache.ts'
import type { Graph } from './model.ts'
import { graphFolder, isInside, listCatalog, outputFolder, resolveSource, type CatalogEntry } from './paths.ts'

const MAX_REPORT_BYTES = 2 * 1024 * 1024
const MAX_CACHED_GRAPHS = 2
const STOP_GRACE_MS = 15_000
const RUN_TIMEOUT_MS = 15 * 60_000
// The command gets only these variables, so no API key or panel token can reach it.
const PASSED_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR']

/** The one `graphify update` command: its name, the folder it analyses, its output and how it ended. */
export type GraphifyActivity = CommandActivity<{ readonly name: string; readonly source: string }>

export interface GraphifyService {
  /** Generating graphs is switched on (--allow-graphify). Reading is always possible. */
  readonly writable: boolean
  catalog(): readonly CatalogEntry[]
  /** The folders `generate` may analyse, and top-level folders that could be added. */
  folders(): { readonly allowed: readonly string[]; readonly suggestions: readonly string[] }
  /** The folders inside one folder of the repository, for the folder picker. "" is the repository. */
  browse(path: unknown): BrowseResult
  /** Replaces the allowed folders (only with --allow-graphify). */
  setFolders(raw: unknown): readonly string[]
  load(id: string): Promise<Graph>
  report(id: string): Promise<string>
  activity(): GraphifyActivity
  /** Starts `graphify update <source>` into graphify-out-<name>. Code only: no model, no network. */
  generate(source: unknown, name: unknown): GraphifyActivity
  cancel(): GraphifyActivity
  shutdown(): void
}

export interface GraphifyServiceOptions {
  readonly repoRoot: string
  /** Folder that holds graphify-out-* and the Graphify checkout. */
  readonly home: string
  readonly binary: string
  readonly env: Readonly<NodeJS.ProcessEnv>
  readonly writable: boolean
  readonly folders: FolderStore
  readonly log: LogFn
  readonly spawn?: Spawn
  readonly signal?: (pid: number, signal: NodeJS.Signals) => void
  readonly graceMs?: number
  readonly timeoutMs?: number
}

/**
 * Signals the command's whole process group (it is started detached, so it leads its own group): graphify
 * extracts with a pool of worker processes, and signalling only the parent would leave them running.
 * Falls back to the single process when there is no group.
 */
export function signalGroup(pid: number, signal: NodeJS.Signals): void {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, signal)
      return
    } catch {
      // no such group or process; try the next target
    }
  }
}

function notFound(): ApiError {
  return new ApiError(404, 'Grafik bulunamadı')
}

/**
 * Reads graph.json files and, only with --allow-graphify, regenerates them by starting `graphify update` as a
 * child process. The command is fixed, the output folder is derived from a checked name, the environment carries
 * no secrets and only one command runs at a time.
 */
export function createGraphifyService(options: GraphifyServiceOptions): GraphifyService {
  const { repoRoot, home, binary, writable, log, folders } = options
  const spawn = options.spawn ?? nodeSpawn
  const tracker = createCommandTracker<{ readonly name: string; readonly source: string }>({ label: 'graphify', log, signal: options.signal ?? signalGroup, graceMs: options.graceMs ?? STOP_GRACE_MS, timeoutMs: options.timeoutMs ?? RUN_TIMEOUT_MS })
  const graphs = createGraphCache(MAX_CACHED_GRAPHS)

  const requireWritable = (): void => {
    if (!writable) throw new ApiError(404, 'Graphify üretimi kapalı. Paneli --allow-graphify ile başlatın.')
  }

  const childEnv = (outDir: string): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(PASSED_ENV.flatMap((key) => (options.env[key] === undefined ? [] : [[key, options.env[key]]]))),
    GRAPHIFY_OUT: outDir,
    GRAPHIFY_NO_TIPS: '1',
    GRAPHIFY_NO_AUTO_REFRESH: '1',
  })

  /** The source folder to analyse, checked: inside the repository, and one the person allowed. */
  function allowedSource(rawSource: unknown): string {
    const source = resolveSource(repoRoot, rawSource)
    const relative = path.relative(fs.realpathSync.native(repoRoot), source).split(path.sep).join('/')
    if (!folders.covers(relative)) throw new ApiError(403, 'Bu klasör Graphify için izinli değil. Önce "Erişilebilir klasörler" listesine ekleyin.')
    return source
  }

  return {
    writable,
    catalog: () => listCatalog(home),
    folders: () => ({ allowed: folders.list(), suggestions: folders.suggestions() }),
    browse(raw) {
      if (raw !== undefined && (typeof raw !== 'string' || raw.length > 500)) throw new ApiError(400, '"path" depo içinde bir klasör yolu olmalı')
      return browseFolder(repoRoot, raw ?? '', folders.covers)
    },
    setFolders(raw) {
      requireWritable()
      const saved = folders.save(raw)
      log('info', 'graphify folders changed', { count: saved.length })
      return saved
    },
    load(id) {
      const folder = graphFolder(home, id)
      return folder ? graphs.load(id, path.join(folder, 'graph.json')) : Promise.reject(notFound())
    },
    async report(id) {
      const folder = graphFolder(home, id)
      const file = folder ? path.join(folder, 'GRAPH_REPORT.md') : undefined
      const info = file ? await fsp.stat(file).catch(() => null) : null
      if (!file || !info?.isFile() || !isInside(home, file)) throw new ApiError(404, 'GRAPH_REPORT.md yok')
      if (info.size > MAX_REPORT_BYTES) throw new ApiError(413, 'GRAPH_REPORT.md çok büyük')
      return redact(await fsp.readFile(file, 'utf8'))
    },
    activity: () => tracker.activity(),

    generate(rawSource, rawName) {
      requireWritable()
      if (tracker.running()) throw new ApiError(409, 'Başka bir Graphify işlemi çalışıyor; bitmesini ya da iptal edilmesini bekleyin.')
      const source = allowedSource(rawSource)
      const out = outputFolder(home, rawName)
      if (!fs.existsSync(binary)) throw new ApiError(503, `Graphify kurulu değil (${path.basename(binary)} bulunamadı). Önce kurun, ya da GRAPHIFY_BIN ile yolunu verin.`)
      // Detached, so the terminal's Ctrl+C does not also interrupt it behind this service's back.
      const proc = spawn(binary, ['update', source], { cwd: repoRoot, env: childEnv(out.dir), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      return tracker.start(proc, { name: out.name, source: path.relative(repoRoot, source) || '.' })
    },

    cancel() {
      requireWritable()
      if (!tracker.cancel()) throw new ApiError(409, 'Çalışan bir Graphify işlemi yok')
      return tracker.activity()
    },

    shutdown: () => tracker.interruptForShutdown(),
  }
}
