import type { QueryFn } from '../../src/lib/run-agent.ts'

/** What a fake query observed. Mutable on purpose: it is test instrumentation. */
export interface Capture {
  params?: Parameters<QueryFn>[0]
  aborted: boolean
}

export const newCapture = (): Capture => ({ aborted: false })

/** Plays back a recorded message sequence, like a finished agent run. */
export function replayQuery(messages: readonly unknown[], capture: Capture = newCapture()): QueryFn {
  return async function* (params) {
    capture.params = params
    for (const message of messages) yield message as never
  }
}

/** Yields the given messages, then stays open until the run is aborted (then ends quietly). */
export function hangingQuery(messages: readonly unknown[], capture: Capture = newCapture()): QueryFn {
  return async function* (params) {
    capture.params = params
    const signal = params.options?.abortController?.signal
    for (const message of messages) yield message as never
    await new Promise<void>((resolve) => {
      if (signal?.aborted) {
        capture.aborted = true
        return resolve()
      }
      signal?.addEventListener('abort', () => {
        capture.aborted = true
        resolve()
      })
    })
  }
}
