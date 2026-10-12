import type { Run, RunSummary } from '../repositories/run-repo.ts'
import type { Batch } from '../services/batch-service.ts'
import type { ClientEvent } from './format.ts'
import { parseSse } from './sse.ts'

export interface ClientOptions {
  readonly baseUrl: string
  readonly token: string
}

export interface AgentInfo {
  readonly name: string
  readonly description: string
}

export interface StartRunOptions {
  /** Wait for the run to finish and return the finished record. */
  readonly wait?: boolean
  readonly signal?: AbortSignal
}

/** Failure talking to the API. `status` is 0 when the server could not be reached. */
export class ClientError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ClientError'
  }
}

const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/** True for http(s) URLs that point at this machine. The token must never leave it. */
export function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && LOOPBACK_HOSTS.includes(url.hostname)
  } catch {
    return false
  }
}

export interface AgentClient {
  listAgents(): Promise<readonly AgentInfo[]>
  startRun(agent: string, task: string, options?: StartRunOptions): Promise<Run>
  /** Every run the API still remembers, newest first. */
  listRuns(): Promise<readonly RunSummary[]>
  getRun(id: string): Promise<Run>
  /** Cancels an active run. */
  cancelRun(id: string): Promise<Run>
  /** Yields run events live and ends when the run does. Aborting the signal ends it quietly. */
  streamEvents(id: string, signal?: AbortSignal): AsyncGenerator<ClientEvent>
}

/** The batch calls, kept apart so that clients that only run single agents need not provide them. */
export interface BatchClient {
  /** Starts the same task on several agents at once. */
  startBatch(agents: readonly string[], task: string, options?: StartRunOptions): Promise<Batch>
  getBatch(id: string): Promise<Batch>
  /** Cancels every run of the batch that is still active. */
  cancelBatch(id: string): Promise<Batch>
  /** Like streamEvents for a whole batch; events carry `runId` and `agent`, the last one `{ batch: true, status }`. */
  streamBatchEvents(id: string, signal?: AbortSignal): AsyncGenerator<ClientEvent>
}

export type FullClient = AgentClient & BatchClient

async function failure(res: Response): Promise<ClientError> {
  const body = (await res.json().catch(() => undefined)) as { error?: string } | undefined
  return new ClientError(res.status, body?.error ?? `HTTP ${res.status}`)
}

interface Transport {
  send(path: string, init?: RequestInit): Promise<Response>
  call<T>(path: string, init?: RequestInit): Promise<T>
}

function createTransport(options: ClientOptions): Transport {
  const base = options.baseUrl.replace(/\/+$/, '')
  const auth = { authorization: `Bearer ${options.token}` }

  const send: Transport['send'] = async (path, init = {}) => {
    try {
      return await fetch(base + path, { ...init, redirect: 'error', headers: { ...auth, ...init.headers } })
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw new ClientError(0, `Cannot reach ${base}. Is the server running? Start it with: npm run sdk:serve`)
    }
  }

  const call: Transport['call'] = async <T>(path: string, init?: RequestInit) => {
    const res = await send(path, init)
    if (!res.ok) throw await failure(res)
    return ((await res.json()) as { data: T }).data
  }

  return { send, call }
}

async function* streamEventsAt(
  transport: Transport,
  path: string,
  signal?: AbortSignal,
): AsyncGenerator<ClientEvent> {
  let res: Response
  try {
    res = await transport.send(path, { signal })
  } catch (error) {
    if (signal?.aborted) return
    throw error
  }
  if (!res.ok) throw await failure(res)
  if (!res.body) return

  try {
    for await (const message of parseSse(res.body as unknown as AsyncIterable<Uint8Array>)) {
      yield {
        seq: Number(message.id),
        type: message.event === 'status' ? 'status' : 'message',
        data: JSON.parse(message.data) as Record<string, unknown>,
      }
    }
  } catch (error) {
    if (!signal?.aborted) throw error
  }
}

/** HTTP client for the local agent API. Throws ClientError on any failure. */
export function createClient(options: ClientOptions): FullClient {
  const transport = createTransport(options)
  const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`

  return {
    listAgents: () => transport.call<readonly AgentInfo[]>('/agents'),
    startRun: (agent, task, opts = {}) =>
      transport.call<Run>(`/agents/${encodeURIComponent(agent)}/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ task, wait: opts.wait === true }),
        signal: opts.signal,
      }),
    startBatch: (agents, task, opts = {}) =>
      transport.call<Batch>('/batches', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agents, task, wait: opts.wait === true }),
        signal: opts.signal,
      }),
    getBatch: (id) => transport.call<Batch>(`/batches/${encodeURIComponent(id)}`),
    cancelBatch: (id) => transport.call<Batch>(`/batches/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    streamBatchEvents: (id, signal) => streamEventsAt(transport, `/batches/${encodeURIComponent(id)}/events`, signal),
    listRuns: () => transport.call<readonly RunSummary[]>('/runs'),
    getRun: (id) => transport.call<Run>(runPath(id)),
    cancelRun: (id) => transport.call<Run>(runPath(id), { method: 'DELETE' }),
    streamEvents: (id, signal) => streamEventsAt(transport, `${runPath(id)}/events`, signal),
  }
}
