import { ClientError, type AgentClient } from '../client/client.ts'
import { ApiError } from '../server/errors.ts'

/** Failures talking to the agent API become client-safe API errors. Anything else stays a 500. */
export function viaClient<T>(call: () => Promise<T>): Promise<T> {
  return call().catch((error: unknown) => {
    if (!(error instanceof ClientError)) throw error
    const passthrough = error.status >= 400 && error.status < 500
    throw new ApiError(passthrough ? error.status : 502, error.status === 0 || passthrough ? error.message : 'The agent API failed')
  })
}

export function requireClient(client: AgentClient | undefined): AgentClient {
  if (!client) throw new ApiError(503, 'Running agents needs AGENT_API_TOKEN (see .env.example) and the agent API (npm run sdk:serve)')
  return client
}
