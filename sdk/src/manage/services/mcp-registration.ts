import type { Exec } from '../exec.ts'

export interface McpStatus {
  /** The `claude` command exists on this machine. */
  readonly available: boolean
  readonly registered: boolean
  readonly connected: boolean
  /** The registration points at another folder than this repository. */
  readonly pathMismatch: boolean
  readonly detail?: string
}

export interface McpRegistration {
  status(): Promise<McpStatus>
  register(): Promise<McpStatus>
  remove(): Promise<McpStatus>
}

export interface McpRegistrationOptions {
  readonly exec: Exec
  readonly repoRoot: string
  readonly name?: string
}

const TIMEOUT_MS = 30_000

/** Registers this repository's MCP bridge with Claude Code (user scope) through the `claude` command, with fixed arguments. */
export function createMcpRegistration({ exec, repoRoot, name = 'local-agents' }: McpRegistrationOptions): McpRegistration {
  const run = (args: readonly string[]) => exec('claude', args, { timeoutMs: TIMEOUT_MS })

  async function status(): Promise<McpStatus> {
    try {
      const { stdout, stderr } = await run(['mcp', 'get', name])
      const text = `${stdout}\n${stderr}`
      if (!new RegExp(`^${name}:`, 'm').test(text)) return { available: true, registered: false, connected: false, pathMismatch: false }
      const args = /^\s*Args:\s*(.*)$/m.exec(text)?.[1] ?? ''
      return {
        available: true,
        registered: true,
        connected: /Status:.*Connected/i.test(text),
        pathMismatch: !args.includes(`--prefix ${repoRoot} `),
        detail: args,
      }
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      return { available: !missing, registered: false, connected: false, pathMismatch: false, detail: missing ? 'claude komutu bulunamadı' : 'claude komutu yanıt vermedi' }
    }
  }

  async function remove(): Promise<McpStatus> {
    await run(['mcp', 'remove', name, '-s', 'user']).catch(() => undefined)
    return status()
  }

  return {
    status,
    remove,
    async register() {
      const current = await status()
      if (!current.available) return current
      if (current.registered) await run(['mcp', 'remove', name, '-s', 'user']).catch(() => undefined)
      await run(['mcp', 'add', '--scope', 'user', name, '--', 'npm', '--prefix', repoRoot, 'run', '--silent', 'sdk:mcp'])
      return status()
    },
  }
}
