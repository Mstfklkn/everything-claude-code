import { spawn as nodeSpawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import { redact } from '../services/redact.ts'
import type { Spawn } from '../services/process-manager.ts'

export interface Step {
  readonly label: string
  readonly file: string
  readonly args: readonly string[]
}

export interface Job {
  readonly id: string
  readonly title: string
  readonly status: 'running' | 'succeeded' | 'failed'
  readonly startedAt: number
  readonly finishedAt?: number
  readonly steps: readonly { readonly label: string; readonly status: 'pending' | 'running' | 'succeeded' | 'failed' }[]
  /** The tail of the combined output, with key-like text hidden. */
  readonly output: readonly string[]
}

export interface JobRunner {
  /** Starts a job made of fixed steps. Only one job runs at a time. */
  start(title: string, steps: readonly Step[]): Job
  get(id: string): Job | undefined
  list(): readonly Job[]
}

export interface JobRunnerOptions {
  readonly cwd: string
  readonly env: Readonly<NodeJS.ProcessEnv>
  readonly spawn?: Spawn
  readonly maxJobs?: number
  readonly maxLines?: number
  readonly log: LogFn
}

/** Runs short, fixed command sequences (for example an update followed by the checks) and keeps their output for polling. */
export function createJobRunner({ cwd, env, spawn = nodeSpawn, maxJobs = 10, maxLines = 400, log }: JobRunnerOptions): JobRunner {
  let jobs: readonly Job[] = []

  const update = (id: string, change: (job: Job) => Job): void => {
    jobs = jobs.map((job) => (job.id === id ? change(job) : job))
  }
  const append = (id: string, text: string): void => {
    const fresh = text.split('\n').filter((line) => line.trim() !== '').map(redact)
    update(id, (job) => ({ ...job, output: [...job.output, ...fresh].slice(-maxLines) }))
  }
  const markStep = (id: string, index: number, status: 'running' | 'succeeded' | 'failed'): void =>
    update(id, (job) => ({ ...job, steps: job.steps.map((step, i) => (i === index ? { ...step, status } : step)) }))

  function runStep(id: string, step: Step): Promise<number> {
    return new Promise((resolve) => {
      const proc = spawn(step.file, step.args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
      for (const stream of [proc.stdout, proc.stderr]) {
        // Only whole lines are redacted, so a token split across two chunks cannot slip through.
        let partial = ''
        stream?.setEncoding('utf8')
        stream?.on('data', (chunk: string) => {
          const parts = (partial + chunk).split('\n')
          partial = parts.pop() ?? ''
          append(id, parts.join('\n'))
        })
        stream?.on('end', () => partial && append(id, partial))
      }
      proc.once('error', (error) => {
        append(id, `[başlatılamadı] ${error.message}`)
        resolve(1)
      })
      proc.once('close', (code) => resolve(code ?? 1))
    })
  }

  async function execute(id: string, steps: readonly Step[]): Promise<void> {
    for (const [index, step] of steps.entries()) {
      markStep(id, index, 'running')
      append(id, `$ ${step.label}`)
      const code = await runStep(id, step)
      markStep(id, index, code === 0 ? 'succeeded' : 'failed')
      if (code !== 0) {
        update(id, (job) => ({ ...job, status: 'failed', finishedAt: Date.now() }))
        log('warn', 'job failed', { jobId: id, step: step.label, code })
        return
      }
    }
    update(id, (job) => ({ ...job, status: 'succeeded', finishedAt: Date.now() }))
    log('info', 'job finished', { jobId: id })
  }

  return {
    start(title, steps) {
      if (jobs.some((job) => job.status === 'running')) throw new ApiError(409, 'Başka bir işlem çalışıyor; bitmesini bekleyin.')
      const job: Job = {
        id: randomUUID(),
        title,
        status: 'running',
        startedAt: Date.now(),
        steps: steps.map((step) => ({ label: step.label, status: 'pending' })),
        output: [],
      }
      jobs = [job, ...jobs].slice(0, maxJobs)
      log('info', 'job started', { jobId: job.id, title })
      void execute(job.id, steps)
      return job
    },
    get: (id) => jobs.find((job) => job.id === id),
    list: () => jobs,
  }
}
