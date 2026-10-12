import fs from 'node:fs'
import path from 'node:path'

import { appendPrivate, ensurePrivateDir } from './private-files.ts'

export const LOG_SOURCES = ['api', 'panel', 'team', 'mcp', 'cli'] as const
export type LogSource = (typeof LOG_SOURCES)[number]

export interface FileSinkOptions {
  readonly dir: string
  readonly source: LogSource
  /** A file that would grow past this many bytes moves on to the next numbered file of the day. */
  readonly maxBytes?: number
  /** Files older than this many days are removed. */
  readonly keepDays?: number
  /** At most this many files of this source are kept. */
  readonly keepFiles?: number
  readonly now?: () => Date
}

export interface FileSink {
  write(line: string): void
}

const DEFAULTS = { maxBytes: 10 * 1024 * 1024, keepDays: 14, keepFiles: 50 }
const DAY_MS = 24 * 60 * 60 * 1000
const pad = (n: number): string => String(n).padStart(2, '0')
export const dayOf = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** `<source>-YYYY-MM-DD.jsonl`, or `<source>-YYYY-MM-DD.<n>.jsonl` for the n-th file of that day. */
export const logFileName = (source: string, day: string, part: number): string => (part === 0 ? `${source}-${day}.jsonl` : `${source}-${day}.${part}.jsonl`)
const NAME = (source: string): RegExp => new RegExp(`^${source}-(\\d{4}-\\d{2}-\\d{2})(?:\\.(\\d+))?\\.jsonl$`)

/** Removes this source's files that are too old or too many. Other files in the folder are never touched. */
export function pruneLogs(dir: string, source: string, keepDays: number, keepFiles: number, now: Date): void {
  const pattern = NAME(source)
  const files = fs.readdirSync(dir)
    .flatMap((name) => {
      const match = pattern.exec(name)
      return match ? [{ name, day: match[1], part: Number(match[2] ?? 0) }] : []
    })
    .sort((a, b) => (a.day === b.day ? a.part - b.part : a.day.localeCompare(b.day)))
  const oldest = dayOf(new Date(now.getTime() - keepDays * DAY_MS))
  const tooMany = Math.max(0, files.length - keepFiles)
  files.forEach((file, index) => {
    if (file.day < oldest || index < tooMany) fs.rmSync(path.join(dir, file.name), { force: true })
  })
}

/** Appends lines to the day's file. Any failure is reported once and never thrown: logging must not stop the program. */
export function createFileSink(options: FileSinkOptions, onFailure: (error: Error) => void = () => {}): FileSink {
  const { dir, source } = options
  const maxBytes = options.maxBytes ?? DEFAULTS.maxBytes
  const keepDays = options.keepDays ?? DEFAULTS.keepDays
  const keepFiles = options.keepFiles ?? DEFAULTS.keepFiles
  const now = options.now ?? (() => new Date())
  let ready = false
  let day = ''
  let part = 0
  let failed = false
  // The size of the open file is counted here: it is read from the disk once per file, not on every line.
  let size = 0

  const fileFor = (): string => path.join(dir, logFileName(source, day, part))
  const sizeOf = (file: string): number => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
  const open = (): void => {
    size = sizeOf(fileFor())
  }

  return {
    write(line) {
      try {
        if (!ready) {
          ensurePrivateDir(dir)
          ready = true
        }
        const today = dayOf(now())
        if (today !== day) {
          day = today
          part = 0
          pruneLogs(dir, source, keepDays, keepFiles, now())
          open()
        }
        const bytes = Buffer.byteLength(line)
        while (size > 0 && size + bytes > maxBytes) {
          part += 1
          open()
        }
        appendPrivate(fileFor(), line)
        size += bytes
        failed = false
      } catch (error) {
        if (!failed) onFailure(error instanceof Error ? error : new Error(String(error)))
        failed = true
      }
    },
  }
}
