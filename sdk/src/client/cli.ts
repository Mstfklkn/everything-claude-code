import { parseArgs, USAGE, type ParsedArgs } from './args.ts'
import { ClientError, createClient, isLoopbackUrl, type AgentClient, type FullClient } from './client.ts'
import { clean, formatEvent } from './format.ts'
import type { Run } from '../repositories/run-repo.ts'
import type { Batch } from '../services/batch-service.ts'

export interface CliIo {
  stdout(text: string): void
  stderr(text: string): void
}

type RunArgs = Extract<ParsedArgs, { kind: 'run' }>

const DEFAULT_URL = 'http://127.0.0.1:8787'
const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2
const EXIT_INTERRUPTED = 130

/** Prints the outcome of a finished run and returns the matching exit code. */
function report(run: Run, json: boolean, io: CliIo): number {
  if (json) {
    io.stdout(`${JSON.stringify(run)}\n`)
  } else if (run.status === 'succeeded') {
    io.stdout(`\n--- result ---\n${clean(run.result ?? '')}\n`)
  } else {
    io.stderr(`\n[error] ${clean(run.error ?? run.status)}\n`)
  }
  return run.status === 'succeeded' ? EXIT_OK : EXIT_FAILED
}

async function waitForRun(client: AgentClient, args: RunArgs, io: CliIo, signal?: AbortSignal): Promise<number> {
  const run = await client.startRun(args.agent, args.task, { wait: true, signal })
  return report(run, args.json, io)
}

async function followRun(client: AgentClient, args: RunArgs, io: CliIo, signal?: AbortSignal): Promise<number> {
  const started = await client.startRun(args.agent, args.task)
  if (!args.json) io.stdout(`[run] ${started.id}\n`)

  for await (const event of client.streamEvents(started.id, signal)) {
    io.stdout(`${args.json ? JSON.stringify(event) : formatEvent(event)}\n`)
  }

  if (signal?.aborted) {
    await client.cancelRun(started.id).catch(() => undefined)
    io.stdout('[run] cancelled\n')
    return EXIT_INTERRUPTED
  }
  return report(await client.getRun(started.id), args.json, io)
}

type BatchArgs = Extract<ParsedArgs, { kind: 'batch' }>

/** Prints the results of a finished batch, one block per agent, and returns the exit code. */
function reportBatch(batch: Batch, json: boolean, io: CliIo): number {
  if (json) {
    io.stdout(`${JSON.stringify(batch)}\n`)
  } else {
    for (const item of batch.items) {
      io.stdout(`\n--- ${clean(item.agent)} (${item.status}) ---\n${clean(item.status === 'succeeded' ? item.result ?? '' : item.error ?? item.status)}\n`)
    }
  }
  return batch.status === 'succeeded' ? EXIT_OK : EXIT_FAILED
}

async function runBatch(client: FullClient, args: BatchArgs, io: CliIo, signal?: AbortSignal): Promise<number> {
  if (args.wait) return reportBatch(await client.startBatch(args.agents, args.task, { wait: true, signal }), args.json, io)

  const started = await client.startBatch(args.agents, args.task)
  if (!args.json) io.stdout(`[batch] ${started.id}\n`)
  for await (const event of client.streamBatchEvents(started.id, signal)) {
    const agent = typeof event.data.agent === 'string' ? `[${clean(event.data.agent)}] ` : ''
    io.stdout(`${args.json ? JSON.stringify(event) : `${agent}${formatEvent(event)}`}\n`)
  }

  if (signal?.aborted) {
    await client.cancelBatch(started.id).catch(() => undefined)
    io.stdout('[batch] cancelled\n')
    return EXIT_INTERRUPTED
  }
  return reportBatch(await client.getBatch(started.id), args.json, io)
}

async function execute(
  client: FullClient,
  parsed: Exclude<ParsedArgs, { kind: 'help' }>,
  io: CliIo,
  signal?: AbortSignal,
): Promise<number> {
  if (parsed.kind === 'list') {
    const agents = await client.listAgents()
    io.stdout(parsed.json ? `${JSON.stringify(agents)}\n` : agents.map((a) => `${clean(a.name)} - ${clean(a.description)}\n`).join(''))
    return EXIT_OK
  }
  if (parsed.kind === 'batch') return runBatch(client, parsed, io, signal)
  return parsed.wait ? waitForRun(client, parsed, io, signal) : followRun(client, parsed, io, signal)
}

/**
 * Command-line client for the local agent API. Returns the process exit code:
 * 0 success, 1 run or server failure, 2 usage or configuration error, 130 interrupted.
 */
export async function runCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: CliIo,
  signal?: AbortSignal,
): Promise<number> {
  let parsed: ParsedArgs
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    io.stderr(`${(error as Error).message}\n\n${USAGE}\n`)
    return EXIT_USAGE
  }
  if (parsed.kind === 'help') {
    io.stdout(`${USAGE}\n`)
    return EXIT_OK
  }

  const token = env.AGENT_API_TOKEN
  if (!token) {
    io.stderr('AGENT_API_TOKEN is not set. Add it to .env (see .env.example) or export it.\n')
    return EXIT_USAGE
  }
  const baseUrl = parsed.url ?? env.AGENT_API_URL ?? DEFAULT_URL
  if (!isLoopbackUrl(baseUrl)) {
    io.stderr(`Refusing to send the token to a non-local server: ${baseUrl}\n`)
    return EXIT_USAGE
  }

  try {
    return await execute(createClient({ baseUrl, token }), parsed, io, signal)
  } catch (error) {
    if (signal?.aborted) return EXIT_INTERRUPTED
    io.stderr(`${error instanceof ClientError ? error.message : `Unexpected error: ${(error as Error).message}`}\n`)
    return EXIT_FAILED
  }
}
