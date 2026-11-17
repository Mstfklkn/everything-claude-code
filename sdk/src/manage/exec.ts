import { execFile } from 'node:child_process'

export interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export interface ExecOptions {
  readonly cwd?: string
  readonly timeoutMs?: number
}

/** Runs one program with fixed arguments (never through a shell). Rejects only when it cannot run or times out. */
export type Exec = (file: string, args: readonly string[], options?: ExecOptions) => Promise<ExecResult>

export const exec: Exec = (file, args, { cwd, timeoutMs = 30_000 } = {}) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { cwd, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && (typeof (error as { code?: unknown }).code !== 'number' || (error as { killed?: boolean }).killed)) return reject(error)
      resolve({ code: error ? (error as unknown as { code: number }).code : 0, stdout, stderr })
    })
  })
