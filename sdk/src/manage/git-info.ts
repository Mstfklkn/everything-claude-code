import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

import { clean } from '../client/format.ts'

const run = promisify(execFile)

export type GitState = 'clean' | 'modified' | 'untracked' | 'unknown'

export interface GitInfo {
  status(file: string): Promise<GitState>
  diff(file: string): Promise<string>
}

const MAX_DIFF_CHARS = 100_000

/** Reads git state through `execFile` (no shell). Callers treat any failure as "unknown". */
export function createGitInfo(root: string): GitInfo {
  const git = async (...args: string[]): Promise<string> =>
    (await run('git', ['-C', root, ...args], { timeout: 5_000, maxBuffer: 1024 * 1024 })).stdout
  const rel = (file: string): string => path.relative(root, file)

  return {
    async status(file) {
      const out = await git('status', '--porcelain', '--', rel(file))
      if (out.trim() === '') return 'clean'
      return out.startsWith('??') ? 'untracked' : 'modified'
    },
    async diff(file) {
      return clean(await git('diff', 'HEAD', '--', rel(file))).slice(0, MAX_DIFF_CHARS)
    },
  }
}
