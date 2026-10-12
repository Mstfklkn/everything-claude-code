import type { ChildProcess } from 'node:child_process'

import type { LogFn } from '../../lib/logger.ts'
import { redact } from '../services/redact.ts'

const MAX_LOG_LINES = 300
const MAX_PARTIAL_CHARS = 8192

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

export interface CommandTrackerOptions {
  readonly log: LogFn
  readonly signal: (pid: number, signal: NodeJS.Signals) => void
  /** After a stop is asked for, how long the command has before it is killed. */
  readonly graceMs: number
  /** How long a command may run before it is asked to stop. */
  readonly timeoutMs: number
}

export interface CommandTracker {
  activity(): GraphifyActivity
  /** True while a command runs. */
  running(): boolean
  /** Takes over a started command: its output (key-like text hidden), its end and its time limit are followed from here. */
  start(proc: ChildProcess, about: { readonly name: string; readonly source: string }): GraphifyActivity
  /** Asks the running command to stop (and kills it after the grace period). False when there is none. */
  cancel(): boolean
  /** Asks a running command to stop, once, when the process that started it is going away. */
  interruptForShutdown(): void
}

/**
 * Follows the one command the Graphify service runs at a time: the tail of its output, how it ended, a time limit and a
 * stop that escalates from SIGINT to SIGKILL. Its state is replaced, never changed in place.
 */
export function createCommandTracker(options: CommandTrackerOptions): CommandTracker {
  const { log, signal, graceMs, timeoutMs } = options
  let activity: GraphifyActivity = { state: 'idle', lines: [] }
  let child: ChildProcess | undefined

  const addLines = (text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    activity = { ...activity, lines: [...activity.lines, ...fresh].slice(-MAX_LOG_LINES) }
  }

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
    activity: () => activity,
    running: () => activity.state === 'running',
    start(proc, about) {
      child = proc
      activity = { state: 'running', name: about.name, source: about.source, startedAt: Date.now(), lines: [] }
      watch(proc)
      log('info', 'graphify command started', { name: about.name, source: about.source })
      return activity
    },
    cancel() {
      const proc = child
      if (!proc || proc.pid === undefined || activity.state !== 'running') return false
      stop(proc)
      log('info', 'graphify command cancel requested', { name: activity.name })
      return true
    },
    interruptForShutdown() {
      if (child?.pid !== undefined && activity.state === 'running' && !activity.cancelRequested) signal(child.pid, 'SIGINT')
    },
  }
}
