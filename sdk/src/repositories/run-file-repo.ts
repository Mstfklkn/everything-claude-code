import fs from 'node:fs'
import path from 'node:path'

import { z } from 'zod'

import { redactContext, redactText } from '../lib/log-redact.ts'
import { appendPrivate, ensurePrivateDir, readPlain, writePrivateAtomic } from '../lib/private-files.ts'
import { createInMemoryRunRepository, isTerminal, type Run, type RunEvent, type RunRepository } from './run-repo.ts'

/** What an interrupted run says: the process that was running it stopped. */
export const INTERRUPTED = 'The API restarted while this run was active'

const MAX_TEXT = 1024 * 1024
const DAY_MS = 24 * 60 * 60 * 1000
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const RUN_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.json$/

const RunSchema = z.object({
  id: z.string().regex(ID),
  agent: z.string(),
  task: z.string(),
  model: z.string().optional(),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  result: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.number(),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
})
const EventSchema = z.object({ seq: z.number().int().min(1), type: z.enum(['status', 'message']), data: z.record(z.string(), z.unknown()) })

export interface FileRunRepositoryOptions {
  /** Where the runs are kept: `<id>.json` and `<id>.events.jsonl`. Created with mode 700. */
  readonly dir: string
  /** Finished runs beyond this many are dropped, oldest first. Default 200. */
  readonly maxRuns?: number
  /** Finished runs older than this many days are dropped. Default 14. */
  readonly keepDays?: number
  readonly now?: () => number
  /** Told once when the disk cannot be written; the runs go on in memory. */
  readonly onFailure?: (error: Error) => void
}

const clip = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text)

/** A run as it goes to disk: secret-looking text hidden, very long text cut. The run in memory is not changed. */
function forDisk(run: Run): Run {
  return { ...run, task: clip(redactText(run.task)), ...(run.result !== undefined && { result: clip(redactText(run.result)) }), ...(run.error !== undefined && { error: clip(redactText(run.error)) }) }
}

function readRun(file: string): Run | undefined {
  const text = readPlain(file)
  if (text === undefined) return undefined
  try {
    return RunSchema.parse(JSON.parse(text)) as Run
  } catch {
    return undefined
  }
}

function readEvents(file: string): readonly RunEvent[] {
  return (readPlain(file) ?? '').split('\n').filter((line) => line !== '').flatMap((line) => {
    try {
      return [EventSchema.parse(JSON.parse(line)) as RunEvent]
    } catch {
      return []
    }
  })
}

/**
 * The run store of the API process, kept on disk so the history survives a restart. Same interface and behaviour as the
 * in-memory store (it is the one doing the work); every change is also written, atomically and readable only by the
 * owner. Text is cleaned of secrets before it is written. A run that was active when the process stopped is marked failed
 * when the next one starts. A disk that cannot be written is reported once and never stops a run.
 */
export function createFileRunRepository(options: FileRunRepositoryOptions): RunRepository {
  const { dir } = options
  const now = options.now ?? Date.now
  const keepDays = options.keepDays ?? 14
  const memory = createInMemoryRunRepository({ maxRuns: options.maxRuns })
  let failed = false
  let usable = true

  const guarded = (action: () => void): void => {
    if (!usable) return
    try {
      action()
      failed = false
    } catch (error) {
      if (!failed) options.onFailure?.(error instanceof Error ? error : new Error(String(error)))
      failed = true
    }
  }
  const runFile = (id: string): string => path.join(dir, `${id}.json`)
  const eventsFile = (id: string): string => path.join(dir, `${id}.events.jsonl`)
  const saveRun = (run: Run): void => guarded(() => writePrivateAtomic(runFile(run.id), `${JSON.stringify(forDisk(run))}\n`))
  const forget = (id: string): void => guarded(() => { for (const file of [runFile(id), eventsFile(id)]) fs.rmSync(file, { force: true }) })

  /** Reads what the last process left, ends what it left active, and drops what is too old or too many. */
  function restore(): void {
    try {
      ensurePrivateDir(dir)
    } catch (error) {
      usable = false
      options.onFailure?.(error instanceof Error ? error : new Error(String(error)))
      return
    }
    const loaded = fs.readdirSync(dir).flatMap((name) => {
      const match = RUN_FILE.exec(name)
      const run = match ? readRun(path.join(dir, name)) : undefined
      return run && run.id === match?.[1] ? [run] : []
    }).sort((a, b) => a.createdAt - b.createdAt)
    const oldest = now() - keepDays * DAY_MS
    for (const run of loaded) {
      if (isTerminal(run.status) && run.createdAt < oldest) {
        forget(run.id)
        continue
      }
      memory.create(run)
      for (const event of readEvents(eventsFile(run.id))) memory.appendEvent(run.id, event.type, event.data)
      if (!isTerminal(run.status)) {
        saveRun(memory.update(run.id, { status: 'failed', error: INTERRUPTED, finishedAt: now() }))
      }
    }
    // The in-memory store drops its oldest finished runs past the limit; their files go too.
    const kept = new Set(memory.list().map((run) => run.id))
    for (const run of loaded) if (!kept.has(run.id)) forget(run.id)
  }
  restore()

  return {
    create(run) {
      if (!ID.test(run.id)) throw new Error(`Invalid run id: ${run.id}`)
      const before = new Set(memory.list().map((each) => each.id))
      const stored = memory.create(run)
      // The memory store makes room by dropping its oldest finished run; its files go with it.
      const after = new Set(memory.list().map((each) => each.id))
      for (const id of before) if (!after.has(id)) forget(id)
      saveRun(stored)
      return stored
    },
    get: (id) => memory.get(id),
    update(id, patch) {
      const updated = memory.update(id, patch)
      saveRun(updated)
      return updated
    },
    list: () => memory.list(),
    appendEvent(id, type, data) {
      const event = memory.appendEvent(id, type, data)
      guarded(() => appendPrivate(eventsFile(id), `${JSON.stringify({ seq: event.seq, type: event.type, data: redactContext(event.data) })}\n`))
      return event
    },
    events: (id) => memory.events(id),
  }
}
