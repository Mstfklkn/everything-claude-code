import path from 'node:path'

import { createFileSink, type LogSource } from './log-file.ts'
import { redactContext, redactText } from './log-redact.ts'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogContext = Readonly<Record<string, unknown>>
export type LogFn = (level: LogLevel, message: string, context?: LogContext) => void

export const LEVEL_ORDER: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3 }
const FIXED_FIELDS = ['timestamp', 'level', 'source', 'message']

/** Structured JSON logger writing one line per entry to stderr. Tests and libraries use it when no logger is passed. */
export const defaultLog: LogFn = (level, message, context) => {
  process.stderr.write(`${JSON.stringify(entryOf(level, message, context))}\n`)
}

/** The fixed fields come last, so a context can never replace them; a context key with the same name is kept as `ctx_<name>`. */
function entryOf(level: LogLevel, message: string, context: LogContext | undefined, source?: string): Record<string, unknown> {
  const cleaned = context ? redactContext(context) : {}
  const extra = Object.fromEntries(Object.entries(cleaned).map(([key, value]) => [FIXED_FIELDS.includes(key) ? `ctx_${key}` : key, value]))
  return { ...extra, timestamp: new Date().toISOString(), level, ...(source ? { source } : {}), message: redactText(message) }
}

/** How loud a request is: a refused or failed one is a warning or an error, a plain read is debug (pollers would fill the log), anything else info. */
export function requestLogLevel(method: string | undefined, status: number): LogLevel {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warn'
  return method === 'GET' || method === 'HEAD' ? 'debug' : 'info'
}

export interface LoggerOptions {
  readonly source: LogSource
  /** Folder of the log files. Without it nothing is written to disk. */
  readonly dir?: string
  /** Entries below this level are dropped. Default info. */
  readonly level?: LogLevel
  /** Also write to stderr. Default true. */
  readonly stderr?: boolean
}

export function parseLevel(raw: string | undefined): LogLevel {
  return raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' ? raw : 'info'
}

/** Reads the log settings of the environment: LOG_DIR (default <root>/logs), LOG_LEVEL, LOG_TO_FILE=0 to switch the files off. */
export function loggerOptionsFromEnv(source: LogSource, root: string, env: Readonly<Record<string, string | undefined>>): LoggerOptions {
  return { source, level: parseLevel(env.LOG_LEVEL), dir: env.LOG_TO_FILE === '0' ? undefined : path.resolve(root, env.LOG_DIR || 'logs') }
}

/**
 * A logger for one process: every entry is cleaned of secrets, then written to stderr and (with a folder) to the day's
 * file as one JSON line. A failing disk is reported once on stderr and never stops the caller.
 */
export function createLogger(options: LoggerOptions): LogFn {
  const minimum = LEVEL_ORDER[options.level ?? 'info']
  const toStderr = options.stderr !== false
  const sink = options.dir ? createFileSink({ dir: options.dir, source: options.source }, (error) => process.stderr.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', message: 'log file not writable', error: error.message })}\n`)) : undefined

  return (level, message, context) => {
    if (LEVEL_ORDER[level] < minimum) return
    const line = `${JSON.stringify(entryOf(level, message, context, options.source))}\n`
    if (toStderr) process.stderr.write(line)
    sink?.write(line)
  }
}
