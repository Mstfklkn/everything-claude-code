import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import type { LogFn } from '../../lib/logger.ts'
import type { ProcessManager } from './process-manager.ts'

export type SignInOutcome = 'started' | 'already-running' | 'external' | 'not-installed' | 'disabled' | 'failed'

export interface OmniRouteLauncher {
  /** Called after a successful sign-in: starts OmniRoute once, and never throws. */
  onSignIn(): Promise<SignInOutcome>
  shutdown(): void
}

export interface OmniRouteLauncherOptions {
  readonly manager: ProcessManager
  readonly port: number
  readonly enabled: boolean
  readonly installed: () => boolean
  readonly listening: (port: number) => Promise<boolean>
  readonly log: LogFn
}

/**
 * Starts OmniRoute the first time somebody signs in to the panel, not when the panel starts. An OmniRoute that
 * already answers (started elsewhere) is left alone, and only a process this launcher started is ever stopped.
 */
export function createOmniRouteLauncher({ manager, port, enabled, installed, listening, log }: OmniRouteLauncherOptions): OmniRouteLauncher {
  return {
    async onSignIn() {
      if (!enabled) return 'disabled'
      if (manager.status().state === 'running') return 'already-running'
      if (!installed()) {
        log('info', 'omniroute not installed, not started (npm install -g omniroute)', { channel: 'omniroute' })
        return 'not-installed'
      }
      try {
        if (await listening(port)) return 'external'
        manager.start()
        log('info', 'omniroute started after sign-in', { channel: 'omniroute', port })
        return 'started'
      } catch (error) {
        log('warn', 'omniroute start failed', { channel: 'omniroute', error: error instanceof Error ? error.message : String(error) })
        return 'failed'
      }
    },
    shutdown: () => manager.shutdown(),
  }
}

/** True when an executable with this name is in one of the PATH folders. */
export function isOnPath(name: string, pathVariable: string | undefined): boolean {
  return (pathVariable ?? '').split(path.delimiter).some((folder) => {
    if (!folder) return false
    try {
      fs.accessSync(path.join(folder, name), fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

/** True when something accepts connections on 127.0.0.1:port. */
export function isListening(port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (result: boolean) => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}
