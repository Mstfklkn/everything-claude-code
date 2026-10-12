import type { ChildProcess } from 'node:child_process'

import type { LogFn } from '../../lib/logger.ts'
import { redact } from './redact.ts'

const MAX_LOG_LINES = 300
const MAX_PARTIAL_CHARS = 8192

/** What is known about the one command a service runs: its state, the tail of its output, how it ended, plus the service's own facts (`Meta`). */
export type CommandActivity<Meta extends object = object> = {
  readonly state: 'idle' | 'running' | 'exited'
  readonly startedAt?: number
  readonly exitedAt?: number
  readonly exitCode?: number | null
  /** A stop was asked for; asking again would interrupt the command a second time, which kills it half-way. */
  readonly cancelRequested?: boolean
  /** The tail of the command's output, with key-like text hidden. */
  readonly lines: readonly string[]
} & Partial<Meta>

export interface CommandTrackerOptions {
  /** Names the command in the log: "<label> command started", "exited", "cancel requested". */
  readonly label: string
  readonly log: LogFn
  readonly signal: (pid: number, signal: NodeJS.Signals) => void
  /** After a stop is asked for, how long the command has before it is killed. */
  readonly graceMs: number
  /** How long a command may run before it is asked to stop. Without it there is no limit. */
  readonly timeoutMs?: number
  /**
   * The event that ends the command: 'close' comes after the output streams ended (no line is lost), 'exit' as soon as
   * the process is gone.
   */
  readonly endEvent?: 'close' | 'exit'
}

export interface CommandTracker<Meta extends object> {
  activity(): CommandActivity<Meta>
  /** True while a command runs. */
  running(): boolean
  /** Takes over a started command: its output (key-like text hidden), its end and its time limit are followed from here. */
  start(proc: ChildProcess, meta: Meta): CommandActivity<Meta>
  /** Asks the running command to stop (and kills it after the grace period). False when none runs; asking twice signals once. */
  cancel(): boolean
  /** Asks a running command to stop, once, when the process that started it is going away. */
  interruptForShutdown(): void
}

/**
 * Follows the one command a service runs at a time: the tail of its output, how it ended, an optional time limit and a stop that
 * escalates from SIGINT to SIGKILL. The state is replaced, never changed in place.
 */
export function createCommandTracker<Meta extends object = object>(options: CommandTrackerOptions): CommandTracker<Meta> {
  const { label, log, signal, graceMs, timeoutMs } = options
  const endEvent = options.endEvent ?? 'close'
  let activity = { state: 'idle', lines: [] } as unknown as CommandActivity<Meta>
  let meta: Meta | undefined
  let child: ChildProcess | undefined

  const update = (patch: Partial<CommandActivity<Meta>>): void => {
    activity = { ...activity, ...patch } as CommandActivity<Meta>
  }

  const addLines = (text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    update({ lines: [...activity.lines, ...fresh].slice(-MAX_LOG_LINES) } as Partial<CommandActivity<Meta>>)
  }

  /** Asks the command to stop (SIGINT to its group), and kills it after the grace period. Used by cancel and the timeout. */
  function stop(proc: ChildProcess, note?: string): void {
    if (proc.pid === undefined || activity.cancelRequested) return
    update({ cancelRequested: true } as Partial<CommandActivity<Meta>>)
    if (note) addLines(note)
    signal(proc.pid, 'SIGINT')
    const force = setTimeout(() => child === proc && proc.pid !== undefined && signal(proc.pid, 'SIGKILL'), graceMs)
    force.unref()
    proc.once(endEvent, () => clearTimeout(force))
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
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => child === proc && stop(proc, '[zaman aşımı] komut çok uzun sürdü, durduruluyor'), timeoutMs)
    timer?.unref()
    const finish = (exitCode: number | null): void => {
      clearTimeout(timer)
      if (child !== proc) return
      child = undefined
      update({ state: 'exited', exitedAt: Date.now(), exitCode } as Partial<CommandActivity<Meta>>)
      log('info', `${label} command exited`, { ...meta, exitCode })
    }
    proc.once('error', (error) => {
      addLines(`[başlatılamadı] ${error.message}`)
      finish(null)
    })
    proc.once(endEvent, (code: number | null) => finish(code))
  }

  return {
    activity: () => activity,
    running: () => activity.state === 'running',
    start(proc, about) {
      child = proc
      meta = about
      activity = { ...about, state: 'running', startedAt: Date.now(), lines: [] } as CommandActivity<Meta>
      watch(proc)
      log('info', `${label} command started`, { ...about } as Readonly<Record<string, unknown>>)
      return activity
    },
    cancel() {
      const proc = child
      if (!proc || proc.pid === undefined || activity.state !== 'running') return false
      const already = activity.cancelRequested === true
      stop(proc)
      if (!already) log('info', `${label} command cancel requested`, { ...meta })
      return true
    },
    interruptForShutdown() {
      if (child?.pid !== undefined && activity.state === 'running' && !activity.cancelRequested) signal(child.pid, 'SIGINT')
    },
  }
}
