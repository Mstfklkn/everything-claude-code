const DEFAULT_PORT = 8787
const MIN_TOKEN_LENGTH = 32

export interface ServerConfig {
  readonly token: string
  readonly port: number
}

/** Reads and validates server settings. Throws with an actionable message. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): ServerConfig {
  const token = env.AGENT_API_TOKEN
  if (!token) {
    throw new Error('AGENT_API_TOKEN must be set. Generate one with: openssl rand -hex 24')
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `AGENT_API_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters. Generate one with: openssl rand -hex 24`,
    )
  }

  const port = Number(env.AGENT_API_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid AGENT_API_PORT: ${env.AGENT_API_PORT}`)
  }
  return { token, port }
}
