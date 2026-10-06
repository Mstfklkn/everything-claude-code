const DEFAULT_PORT = 8788
const DEFAULT_AGENT_API_URL = 'http://127.0.0.1:8787'

export interface ManageConfig {
  readonly port: number
  /** Token of the agent API. Without it the panel works but cannot run agents. */
  readonly agentToken?: string
  readonly agentUrl: string
}

/** Reads panel settings from the environment. Throws with an actionable message. */
export function readManageConfig(env: Readonly<Record<string, string | undefined>>): ManageConfig {
  const port = Number(env.MANAGE_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid MANAGE_PORT: ${env.MANAGE_PORT}`)
  return {
    port,
    agentToken: env.AGENT_API_TOKEN || undefined,
    agentUrl: env.AGENT_API_URL || DEFAULT_AGENT_API_URL,
  }
}
