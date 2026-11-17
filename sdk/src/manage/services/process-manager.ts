import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

import type { LogFn } from '../../lib/logger.ts'
import { redact } from './redact.ts'

export interface ProcessSpec {
  readonly file: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<NodeJS.ProcessEnv>
}

export type Spawn = (file: string, args: readonly string[], options: SpawnOptions) => ChildProcess

export interface ProcessStatus {
  readonly state: 'stopped' | 'running' | 'exited'
  readonly pid?: number
  readonly startedAt?: number
  readonly exitedAt?: number
  readonly exitCode?: number | null
  readonly signal?: string | null
}

export interface ProcessManager {
  /** Starts the process. Throws when it is already running. */
  start(): ProcessStatus
  /** Asks politely, then forcefully after the grace period, and resolves once it is gone. */
  stop(): Promise<ProcessStatus>
  status(): ProcessStatus
  /** The latest output lines with anything key-like hidden. */
  logs(): readonly string[]
  /** Synchronous last-resort stop for when the panel itself exits. */
  shutdown(): void
}

export interface ProcessManagerOptions {
  readonly spec: ProcessSpec
  readonly spawn?: Spawn
  readonly maxLogLines?: number
  readonly graceMs?: number
  readonly log: LogFn
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, signal)
      return
    } catch {
      // try the next form, then give up: the process is already gone
    }
  }
}

/** Runs one fixed command as a child process of the panel, with a bounded, redacted log. */
export function createProcessManager({ spec, spawn = nodeSpawn, maxLogLines = 500, graceMs = 5000, log }: ProcessManagerOptions): ProcessManager {
  let status: ProcessStatus = { state: 'stopped' }
  let lines: readonly string[] = []
  let child: ChildProcess | undefined
  let exited: Promise<void> = Promise.resolve()

  const addLines = (text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    lines = [...lines, ...fresh].slice(-maxLogLines)
  }

  function listen(proc: ChildProcess): void {
    for (const stream of [proc.stdout, proc.stderr]) {
      let partial = ''
      stream?.setEncoding('utf8')
      stream?.on('data', (chunk: string) => {
        const parts = (partial + chunk).split('\n')
        partial = parts.pop() ?? ''
        addLines(parts.join('\n'))
      })
      stream?.on('end', () => partial && addLines(partial))
    }
  }

  return {
    start() {
      if (status.state === 'running') throw new Error('already running')
      lines = []
      const proc = spawn(spec.file, spec.args, { cwd: spec.cwd, env: spec.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child = proc
      status = { state: 'running', pid: proc.pid, startedAt: Date.now() }
      listen(proc)
      exited = new Promise((resolve) => {
        proc.once('exit', (exitCode, signal) => {
          if (child === proc) status = { state: 'exited', pid: proc.pid, startedAt: status.startedAt, exitedAt: Date.now(), exitCode, signal }
          log('info', 'managed process exited', { pid: proc.pid, exitCode, signal })
          resolve()
        })
        proc.once('error', (error) => {
          addLines(`[başlatılamadı] ${error.message}`)
          status = { state: 'exited', startedAt: status.startedAt, exitedAt: Date.now(), exitCode: null, signal: null }
          resolve()
        })
      })
      log('info', 'managed process started', { pid: proc.pid })
      return status
    },

    async stop() {
      const proc = child
      if (!proc || status.state !== 'running' || proc.pid === undefined) return status
      signalGroup(proc.pid, 'SIGTERM')
      const force = setTimeout(() => signalGroup(proc.pid as number, 'SIGKILL'), graceMs)
      await exited
      clearTimeout(force)
      return status
    },

    status: () => status,
    logs: () => lines,

    shutdown() {
      if (child?.pid !== undefined && status.state === 'running') signalGroup(child.pid, 'SIGTERM')
    },
  }
}
