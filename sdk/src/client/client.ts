import type { Run, RunSummary } from '../repositories/run-repo.ts'
import type { Batch } from '../services/batch-service.ts'
import type { BoardMessage } from '../services/board.ts'
import type { FileChange } from '../services/workspace.ts'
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
  /** A model of the catalog to use instead of the agent's own (see ModelClient.listModels). */
  readonly model?: string
  readonly signal?: AbortSignal
}

export interface StartBatchOptions extends StartRunOptions {
  /** One goal for the whole batch; every item gets it in front of its own task. */
  readonly goal?: string
  /** Lets the runs leave notes for each other on a shared board (at most 5 items). */
  readonly talk?: boolean
  /** Lets the runs change files (needs `talk`; the server must have AGENT_ALLOW_WRITE=1). */
  readonly write?: boolean
  /** An agent that combines the answers into one report (`summary` of the finished batch). */
  readonly merge?: string
}

export interface BatchItemInput {
  readonly agent: string
  readonly task: string
  readonly model?: string
}

export interface ModelInfo {
  readonly id: string
  readonly label: string
  readonly note?: string
  readonly kind: 'alias' | 'custom'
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
  startBatch(agents: readonly string[], task: string, options?: StartBatchOptions): Promise<Batch>
  /** Starts several agents at once, each with its own task. */
  startBatchItems(items: readonly BatchItemInput[], options?: StartBatchOptions): Promise<Batch>
  /** The notes the runs of a batch started with `talk` left for each other. */
  getBatchBoard(id: string): Promise<readonly BoardMessage[]>
  /** The files the runs of a batch started with `write` changed. */
  getBatchChanges(id: string): Promise<readonly FileChange[]>
  getBatch(id: string): Promise<Batch>
  /** Cancels every run of the batch that is still active. */
  cancelBatch(id: string): Promise<Batch>
  /** Like streamEvents for a whole batch; events carry `runId` and `agent`, the last one `{ batch: true, status }`. */
  streamBatchEvents(id: string, signal?: AbortSignal): AsyncGenerator<ClientEvent>
}

export interface ConnectorSummary {
  readonly name: string
  readonly description: string
  readonly host: string
  readonly enabled: boolean
  readonly keySet: boolean
  readonly fields: readonly { readonly name: string; readonly required: boolean; readonly maxLength: number }[]
}

export interface ConnectorAnswer {
  readonly text: string
  readonly citations: readonly string[]
}

/** The outside services (web search and the like) the API can call for you. */
export interface ConnectorClient {
  listConnectors(): Promise<readonly ConnectorSummary[]>
  callConnector(name: string, input: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<ConnectorAnswer>
}

/** The catalog of models a run may ask for. */
export interface ModelClient {
  listModels(): Promise<readonly ModelInfo[]>
}

export type FullClient = AgentClient & BatchClient & ModelClient & ConnectorClient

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
function postBatch(transport: Transport, shape: Readonly<Record<string, unknown>>, opts: StartBatchOptions): Promise<Batch> {
  const extras = { ...(opts.model !== undefined && { model: opts.model }), ...(opts.goal !== undefined && { goal: opts.goal }), ...(opts.talk !== undefined && { talk: opts.talk }), ...(opts.write !== undefined && { write: opts.write }), ...(opts.merge !== undefined && { merge: opts.merge }) }
  return transport.call<Batch>('/batches', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...shape, wait: opts.wait === true, ...extras }),
    signal: opts.signal,
  })
}

export function createClient(options: ClientOptions): FullClient {
  const transport = createTransport(options)
  const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`

  return {
    listAgents: () => transport.call<readonly AgentInfo[]>('/agents'),
    listModels: () => transport.call<readonly ModelInfo[]>('/models'),
    listConnectors: () => transport.call<readonly ConnectorSummary[]>('/connectors'),
    callConnector: (name, input, signal) =>
      transport.call<ConnectorAnswer>(`/connectors/${encodeURIComponent(name)}/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input }), signal }),
    startRun: (agent, task, opts = {}) =>
      transport.call<Run>(`/agents/${encodeURIComponent(agent)}/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ task, wait: opts.wait === true, ...(opts.model !== undefined && { model: opts.model }) }),
        signal: opts.signal,
      }),
    startBatch: (agents, task, opts = {}) => postBatch(transport, { agents, task }, opts),
    startBatchItems: (items, opts = {}) => postBatch(transport, { items }, opts),
    getBatchBoard: (id) => transport.call<readonly BoardMessage[]>(`/batches/${encodeURIComponent(id)}/board`),
    getBatchChanges: (id) => transport.call<readonly FileChange[]>(`/batches/${encodeURIComponent(id)}/changes`),
    getBatch: (id) => transport.call<Batch>(`/batches/${encodeURIComponent(id)}`),
    cancelBatch: (id) => transport.call<Batch>(`/batches/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    streamBatchEvents: (id, signal) => streamEventsAt(transport, `/batches/${encodeURIComponent(id)}/events`, signal),
    listRuns: () => transport.call<readonly RunSummary[]>('/runs'),
    getRun: (id) => transport.call<Run>(runPath(id)),
    cancelRun: (id) => transport.call<Run>(runPath(id), { method: 'DELETE' }),
    streamEvents: (id, signal) => streamEventsAt(transport, `${runPath(id)}/events`, signal),
  }
}
