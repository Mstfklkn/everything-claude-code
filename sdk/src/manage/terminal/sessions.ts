import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'

import type { LogFn } from '../../lib/logger.ts'
import type { Command } from './sandbox.ts'

export interface PtyProcess {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  pause(): void
  resume(): void
  kill(signal?: string): void
  onData(listener: (data: string) => void): void
  onExit(listener: (exitCode: number) => void): void
}

export interface PtyOptions {
  readonly cols: number
  readonly rows: number
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
}

export type SpawnPty = (command: Command, options: PtyOptions) => PtyProcess

export type ServerMessage = { readonly t: 'o'; readonly d: string } | { readonly t: 'x'; readonly code: number }

/** Where a session's output goes (a WebSocket in production). */
export interface Sink {
  send(message: ServerMessage): void
  /** Bytes queued but not yet sent; used to slow the shell down for a slow browser. */
  backlog(): number
  close(): void
}

export interface SessionHandle {
  input(data: unknown): void
  resize(cols: unknown, rows: unknown): void
  close(reason: string): void
}

export interface SessionManager {
  /** Starts a shell, or returns undefined when too many sessions are open. */
  open(sink: Sink): SessionHandle | undefined
  count(): number
  closeAll(): void
}

export interface SessionManagerOptions {
  readonly spawn: SpawnPty
  readonly command: Command
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly maxSessions?: number
  readonly idleMs?: number
  readonly log: LogFn
}

const MAX_INPUT_CHARS = 64 * 1024
const BACKLOG_HIGH = 1024 * 1024
const BACKLOG_LOW = 128 * 1024
const MAX_DIMENSION = 500
const KILL_GRACE_MS = 2000

/** Names that hold a secret: any key, token, password or credential, and everything of the model provider. */
const SECRET_NAME = /^ANTHROPIC_|(^|_)(API_?KEY|ACCESS_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?)($|_)/i

/** The environment of the shell: the panel's own, minus anything that looks like a secret and npm's script variables (the login shell reads the person's own startup files afterwards). */
export function shellEnvironment(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !/^(npm_|AGENT_API_|MANAGE_)/.test(entry[0]) && !SECRET_NAME.test(entry[0]) && !['INIT_CWD', 'NODE_OPTIONS'].includes(entry[0]),
  )
  return { LANG: 'en_US.UTF-8', ...Object.fromEntries(kept), TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}

const dimension = (value: unknown): number | undefined =>
  Number.isInteger(value) && (value as number) >= 1 ? Math.min(value as number, MAX_DIMENSION) : undefined

/** Direct children of a process, so background jobs that left the shell's process group can be ended too. */
function descendants(pid: number): number[] {
  try {
    const children = execFileSync('/usr/bin/pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number)
    return children.flatMap((child) => [child, ...descendants(child)])
  } catch {
    return []
  }
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch {
    // already gone
  }
}

function endProcessTree(pty: PtyProcess): void {
  const tree = [pty.pid, ...descendants(pty.pid)]
  for (const pid of tree) signal(pid, 'SIGHUP')
  signal(-pty.pid, 'SIGHUP')
  try {
    pty.kill('SIGHUP')
  } catch {
    // already gone
  }
  const timer = setTimeout(() => {
    for (const pid of tree) signal(pid, 'SIGKILL')
    signal(-pty.pid, 'SIGKILL')
  }, KILL_GRACE_MS)
  timer.unref()
}

/** Runs shells in pseudo-terminals. At most `maxSessions` at once; idle ones are closed; nothing outlives its connection. */
export function createSessionManager(options: SessionManagerOptions): SessionManager {
  const { spawn, command, cwd, env, log } = options
  const maxSessions = options.maxSessions ?? 2
  const idleMs = options.idleMs ?? 30 * 60_000
  const active = new Map<string, () => void>()

  function open(sink: Sink): SessionHandle | undefined {
    if (active.size >= maxSessions) return undefined
    const id = randomUUID().slice(0, 8)
    const startedAt = Date.now()
    let lastActivity = Date.now()
    let finished = false
    let paused = false
    const pty = spawn(command, { cols: 80, rows: 24, cwd, env })

    const idleTimer = setInterval(() => {
      if (Date.now() - lastActivity >= idleMs) close('idle')
    }, Math.max(50, Math.min(idleMs / 4, 30_000)))
    idleTimer.unref()

    function finish(reason: string, code: number | undefined): void {
      if (finished) return
      finished = true
      clearInterval(idleTimer)
      active.delete(id)
      if (code !== undefined) sink.send({ t: 'x', code })
      sink.close()
      log('info', 'terminal session closed', { channel: 'terminal', sessionId: id, reason, exitCode: code, durationMs: Date.now() - startedAt })
    }

    function close(reason: string): void {
      if (finished) return
      endProcessTree(pty)
      finish(reason, undefined)
    }

    function relieve(): void {
      if (!paused) return
      const poll = setInterval(() => {
        if (finished || sink.backlog() < BACKLOG_LOW) {
          clearInterval(poll)
          paused = false
          if (!finished) pty.resume()
        }
      }, 25)
    }

    pty.onData((data) => {
      lastActivity = Date.now()
      sink.send({ t: 'o', d: data })
      if (!paused && sink.backlog() > BACKLOG_HIGH) {
        paused = true
        pty.pause()
        relieve()
      }
    })
    pty.onExit((exitCode) => finish('exited', exitCode))

    active.set(id, () => close('shutdown'))
    log('info', 'terminal session opened', { channel: 'terminal', sessionId: id, pid: pty.pid })

    return {
      input(data) {
        if (finished || typeof data !== 'string' || data.length === 0 || data.length > MAX_INPUT_CHARS) return
        lastActivity = Date.now()
        pty.write(data)
      },
      resize(cols, rows) {
        const c = dimension(cols)
        const r = dimension(rows)
        if (!finished && c && r) pty.resize(c, r)
      },
      close,
    }
  }

  return {
    open,
    count: () => active.size,
    closeAll: () => [...active.values()].forEach((stop) => stop()),
  }
}
