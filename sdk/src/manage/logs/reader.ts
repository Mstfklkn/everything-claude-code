import fs from 'node:fs'
import path from 'node:path'

import { LOG_SOURCES, type LogSource } from '../../lib/log-file.ts'
import { LEVEL_ORDER, type LogLevel } from '../../lib/logger.ts'

const TAIL_BYTES = 1024 * 1024
const MAX_LIMIT = 500
const MAX_TOTAL_BYTES = 4 * 1024 * 1024
const FILE = /^(?<source>[a-z]+)-(?<day>\d{4}-\d{2}-\d{2})(?:\.(?<part>\d+))?\.jsonl$/

export interface LogRecord {
  readonly timestamp: string
  readonly level: LogLevel
  readonly source: string
  readonly message: string
  readonly context: Readonly<Record<string, unknown>>
}

export interface LogQuery {
  readonly source?: string
  readonly level?: string
  readonly q?: string
  readonly limit?: number
}

export const isLogSource = (value: string): value is LogSource => (LOG_SOURCES as readonly string[]).includes(value)
export const isLogLevel = (value: string): value is LogLevel => Object.hasOwn(LEVEL_ORDER, value)

/** The log files of the folder, newest first. Only names of the exact pattern, and only plain files, are listed. */
function listFiles(dir: string, source: string | undefined): readonly string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .flatMap((name) => {
      const match = FILE.exec(name)?.groups
      if (!match || !isLogSource(match.source) || (source !== undefined && match.source !== source)) return []
      const stat = fs.lstatSync(path.join(dir, name))
      return stat.isFile() ? [{ name, day: match.day, part: Number(match.part ?? 0) }] : []
    })
    .sort((a, b) => (a.day === b.day ? b.part - a.part : b.day.localeCompare(a.day)))
    .map((file) => file.name)
}

/** The last megabyte of a file as lines. The first line may be cut, so it is dropped when the file was cut. */
function tailLines(file: string): readonly string[] {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const size = fs.fstatSync(fd).size
    const start = Math.max(0, size - TAIL_BYTES)
    const buffer = Buffer.alloc(size - start)
    fs.readSync(fd, buffer, 0, buffer.length, start)
    const lines = buffer.toString('utf8').split('\n').filter((line) => line !== '')
    return start > 0 ? lines.slice(1) : lines
  } finally {
    fs.closeSync(fd)
  }
}

function parse(line: string): LogRecord | undefined {
  try {
    const { timestamp, level, source, message, ...context } = JSON.parse(line) as Record<string, unknown>
    if (typeof timestamp !== 'string' || typeof message !== 'string' || typeof level !== 'string' || !isLogLevel(level)) return undefined
    return { timestamp, level, source: typeof source === 'string' ? source : '', message, context }
  } catch {
    return undefined
  }
}

/** The newest records matching the query, newest first. Bad lines are skipped; the files are never changed. */
export function readLogs(dir: string, query: LogQuery): readonly LogRecord[] {
  const limit = Math.min(Math.max(query.limit ?? 200, 1), MAX_LIMIT)
  const minimum = query.level !== undefined && isLogLevel(query.level) ? LEVEL_ORDER[query.level] : 0
  const needle = (query.q ?? '').toLowerCase()
  const found: LogRecord[] = []
  const perSource = new Map<string, number>()
  let bytesRead = 0
  for (const name of listFiles(dir, query.source)) {
    const source = FILE.exec(name)?.groups?.source ?? ''
    // Files come newest first: a source that already has enough records needs no older file, and the total read is capped.
    if ((perSource.get(source) ?? 0) >= limit) continue
    if (bytesRead >= MAX_TOTAL_BYTES) break
    bytesRead += Math.min(fs.statSync(path.join(dir, name)).size, TAIL_BYTES)
    const records = tailLines(path.join(dir, name)).map(parse).filter((record): record is LogRecord => record !== undefined).reverse()
    for (const record of records) {
      if (LEVEL_ORDER[record.level] < minimum) continue
      if (needle !== '' && !`${record.message} ${JSON.stringify(record.context)}`.toLowerCase().includes(needle)) continue
      found.push(record)
      perSource.set(source, (perSource.get(source) ?? 0) + 1)
      if ((perSource.get(source) ?? 0) >= limit) break
    }
  }
  // Files of different sources interleave, so the newest records are picked by their time, not by file order.
  return [...found].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit)
}
