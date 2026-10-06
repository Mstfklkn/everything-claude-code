import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Exec } from '../exec.ts'

export interface RepoStatus {
  readonly branch?: string
  readonly head?: string
  readonly remote?: string
  readonly ahead?: number
  readonly behind?: number
  readonly changedFiles?: number
}

export interface PluginStatus {
  readonly installed: boolean
  readonly installedCommit?: string
  readonly installedAt?: string
  /** The installed copy is not the commit checked out in this repository. */
  readonly outdated?: boolean
}

const PLUGIN_ID = 'everything-claude-code@everything-claude-code'

/** The remote address without credentials, which can appear in a URL. */
export function cleanRemote(url: string): string {
  return url.trim().replace(/\/\/[^/@\s]+@/, '//')
}

export interface RepoStatusService {
  repo(): Promise<RepoStatus>
  plugin(): Promise<PluginStatus>
}

/** Read-only facts about the git checkout and the installed Claude Code plugin copy. */
export function createRepoStatus(root: string, exec: Exec, pluginsFile = path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json')): RepoStatusService {
  const git = async (...args: string[]): Promise<string | undefined> => {
    try {
      const { code, stdout } = await exec('git', ['-C', root, ...args], { timeoutMs: 10_000 })
      return code === 0 ? stdout.trim() : undefined
    } catch {
      return undefined
    }
  }

  return {
    async repo() {
      const [branch, head, remote, counts, changed] = await Promise.all([
        git('rev-parse', '--abbrev-ref', 'HEAD'),
        git('rev-parse', 'HEAD'),
        git('remote', 'get-url', 'origin'),
        git('rev-list', '--left-right', '--count', '@{u}...HEAD'),
        git('status', '--porcelain'),
      ])
      const [behind, ahead] = (counts ?? '').split(/\s+/).map(Number)
      return {
        branch,
        head: head?.slice(0, 12),
        remote: remote ? cleanRemote(remote) : undefined,
        ...(counts !== undefined && Number.isInteger(ahead) && { ahead, behind }),
        changedFiles: changed === undefined ? undefined : changed.split('\n').filter(Boolean).length,
      }
    },

    async plugin() {
      try {
        const registry = JSON.parse(fs.readFileSync(pluginsFile, 'utf8')) as { plugins?: Record<string, { gitCommitSha?: string; lastUpdated?: string }[]> }
        const entry = registry.plugins?.[PLUGIN_ID]?.[0]
        if (!entry) return { installed: false }
        const head = await git('rev-parse', 'HEAD')
        return { installed: true, installedCommit: entry.gitCommitSha?.slice(0, 12), installedAt: entry.lastUpdated, outdated: head !== undefined && entry.gitCommitSha !== undefined ? !head.startsWith(entry.gitCommitSha.slice(0, 12)) : undefined }
      } catch {
        return { installed: false }
      }
    },
  }
}
