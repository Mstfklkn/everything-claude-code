export type LogLevel = 'info' | 'warn' | 'error'
export type LogContext = Readonly<Record<string, unknown>>
export type LogFn = (level: LogLevel, message: string, context?: LogContext) => void

/** Structured JSON logger writing one line per entry to stderr. */
export const defaultLog: LogFn = (level, message, context) => {
  const entry = { timestamp: new Date().toISOString(), level, message, ...context }
  process.stderr.write(`${JSON.stringify(entry)}\n`)
}
