import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import type { Spawn } from '../services/process-manager.ts'
import { redact } from '../services/redact.ts'
import type { FolderStore } from './folders.ts'
import { parseGraph, type Graph } from './model.ts'
import { graphFolder, isInside, listCatalog, outputFolder, resolveSource, type CatalogEntry } from './paths.ts'

const MAX_GRAPH_BYTES = 50 * 1024 * 1024
const MAX_REPORT_BYTES = 2 * 1024 * 1024
const MAX_CACHED_GRAPHS = 2
const MAX_LOG_LINES = 300
const MAX_PARTIAL_CHARS = 8192
const STOP_GRACE_MS = 15_000
const RUN_TIMEOUT_MS = 15 * 60_000
// The command gets only these variables, so no API key or panel token can reach it.
const PASSED_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR']

export interface GraphifyActivity {
  readonly state: 'idle' | 'running' | 'exited'
  readonly name?: string
  readonly source?: string
  readonly startedAt?: number
  readonly exitedAt?: number
  readonly exitCode?: number | null
  readonly cancelRequested?: boolean
  /** The tail of the command's output, with key-like text hidden. */
  readonly lines: readonly string[]
}

export interface GraphifyService {
  /** Generating graphs is switched on (--allow-graphify). Reading is always possible. */
  readonly writable: boolean
  catalog(): readonly CatalogEntry[]
  /** The folders `generate` may analyse, and top-level folders that could be added. */
  folders(): { readonly allowed: readonly string[]; readonly suggestions: readonly string[] }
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

async function readGraph(file: string): Promise<Graph> {
  const handle = await fsp.open(file, 'r')
  try {
    if ((await handle.stat()).size > MAX_GRAPH_BYTES) throw new ApiError(413, 'graph.json çok büyük')
    return parseGraph(JSON.parse(await handle.readFile('utf8')))
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(422, error instanceof Error ? error.message : 'graph.json okunamadı')
  } finally {
    await handle.close()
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
  const signal = options.signal ?? signalGroup
  const graceMs = options.graceMs ?? STOP_GRACE_MS
  const timeoutMs = options.timeoutMs ?? RUN_TIMEOUT_MS

  let activity: GraphifyActivity = { state: 'idle', lines: [] }
  let child: ChildProcess | undefined
  let cache = new Map<string, { readonly key: string; readonly graph: Promise<Graph> }>()

  const addLines = (text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    activity = { ...activity, lines: [...activity.lines, ...fresh].slice(-MAX_LOG_LINES) }
  }

  const requireWritable = (): void => {
    if (!writable) throw new ApiError(404, 'Graphify üretimi kapalı. Paneli --allow-graphify ile başlatın.')
  }

  const childEnv = (outDir: string): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(PASSED_ENV.flatMap((key) => (options.env[key] === undefined ? [] : [[key, options.env[key]]]))),
    GRAPHIFY_OUT: outDir,
    GRAPHIFY_NO_TIPS: '1',
    GRAPHIFY_NO_AUTO_REFRESH: '1',
  })

  /** Asks the command to stop (SIGINT to its group), and kills it after the grace period. Used by cancel and the timeout. */
  function stop(proc: ChildProcess, note?: string): void {
    if (proc.pid === undefined || activity.cancelRequested) return
    activity = { ...activity, cancelRequested: true }
    if (note) addLines(note)
    signal(proc.pid, 'SIGINT')
    const force = setTimeout(() => child === proc && proc.pid !== undefined && signal(proc.pid, 'SIGKILL'), graceMs)
    force.unref()
    proc.once('close', () => clearTimeout(force))
  }

  function readStream(proc: ChildProcess, stream: NodeJS.ReadableStream | null): void {
    let partial = ''
    stream?.setEncoding('utf8')
    stream?.on('data', (chunk: string) => {
      const parts = (partial + chunk).split('\n')
      partial = parts.pop() ?? ''
      if (partial.length > MAX_PARTIAL_CHARS) {
        parts.push(partial)
        partial = ''
      }
      if (child === proc) addLines(parts.join('\n'))
    })
    stream?.on('end', () => partial && child === proc && addLines(partial))
  }

  function watch(proc: ChildProcess): void {
    readStream(proc, proc.stdout)
    readStream(proc, proc.stderr)
    const timer = setTimeout(() => child === proc && stop(proc, '[zaman aşımı] komut çok uzun sürdü, durduruluyor'), timeoutMs)
    timer.unref()
    // 'close' (not 'exit'): it comes after the output streams ended, so the last lines are not lost.
    const finish = (exitCode: number | null): void => {
      clearTimeout(timer)
      if (child !== proc) return
      child = undefined
      activity = { ...activity, state: 'exited', exitedAt: Date.now(), exitCode }
      log('info', 'graphify command exited', { name: activity.name, exitCode })
    }
    proc.once('error', (error) => {
      addLines(`[başlatılamadı] ${error.message}`)
      finish(null)
    })
    proc.once('close', (code) => finish(code))
  }

  return {
    writable,
    catalog: () => listCatalog(home),
    folders: () => ({ allowed: folders.list(), suggestions: folders.suggestions() }),
    setFolders(raw) {
      requireWritable()
      const saved = folders.save(raw)
      log('info', 'graphify folders changed', { count: saved.length })
      return saved
    },
    load(id) {
      const folder = graphFolder(home, id)
      if (!folder) return Promise.reject(notFound())
      const file = path.join(folder, 'graph.json')
      const info = fs.statSync(file, { throwIfNoEntry: false })
      if (!info) return Promise.reject(notFound())
      const key = `${info.mtimeMs}:${info.size}`
      const cached = cache.get(id)
      if (cached?.key === key) return cached.graph
      const graph = readGraph(file)
      // Keeps the most recent few graphs only, and forgets a failed read so the next call tries again.
      cache = new Map([...cache.entries()].filter(([otherId]) => otherId !== id).slice(-(MAX_CACHED_GRAPHS - 1)).concat([[id, { key, graph }]]))
      graph.catch(() => {
        if (cache.get(id)?.graph === graph) cache = new Map([...cache].filter(([otherId]) => otherId !== id))
      })
      return graph
    },
    async report(id) {
      const folder = graphFolder(home, id)
      const file = folder ? path.join(folder, 'GRAPH_REPORT.md') : undefined
      const info = file ? await fsp.stat(file).catch(() => null) : null
      if (!file || !info?.isFile() || !isInside(home, file)) throw new ApiError(404, 'GRAPH_REPORT.md yok')
      if (info.size > MAX_REPORT_BYTES) throw new ApiError(413, 'GRAPH_REPORT.md çok büyük')
      return redact(await fsp.readFile(file, 'utf8'))
    },
    activity: () => activity,

    generate(rawSource, rawName) {
      requireWritable()
      if (activity.state === 'running') throw new ApiError(409, 'Başka bir Graphify işlemi çalışıyor; bitmesini ya da iptal edilmesini bekleyin.')
      const source = resolveSource(repoRoot, rawSource)
      const relative = path.relative(fs.realpathSync.native(repoRoot), source).split(path.sep).join('/')
      if (!folders.covers(relative)) throw new ApiError(403, 'Bu klasör Graphify için izinli değil. Önce "Erişilebilir klasörler" listesine ekleyin.')
      const out = outputFolder(home, rawName)
      if (!fs.existsSync(binary)) throw new ApiError(503, `Graphify kurulu değil (${path.basename(binary)} bulunamadı). Önce kurun, ya da GRAPHIFY_BIN ile yolunu verin.`)
      // Detached, so the terminal's Ctrl+C does not also interrupt it behind this service's back.
      const proc = spawn(binary, ['update', source], { cwd: repoRoot, env: childEnv(out.dir), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child = proc
      activity = { state: 'running', name: out.name, source: path.relative(repoRoot, source) || '.', startedAt: Date.now(), lines: [] }
      watch(proc)
      log('info', 'graphify command started', { name: out.name, source: activity.source })
      return activity
    },

    cancel() {
      requireWritable()
      const proc = child
      if (!proc || proc.pid === undefined || activity.state !== 'running') throw new ApiError(409, 'Çalışan bir Graphify işlemi yok')
      stop(proc)
      log('info', 'graphify command cancel requested', { name: activity.name })
      return activity
    },

    shutdown() {
      if (child?.pid !== undefined && activity.state === 'running' && !activity.cancelRequested) signal(child.pid, 'SIGINT')
    },
  }
}
