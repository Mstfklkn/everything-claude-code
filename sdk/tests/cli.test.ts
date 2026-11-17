import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { runCli } from '../src/client/cli.ts'
import { createApiServer } from '../src/server/server.ts'
import { streamAgent } from '../src/lib/run-agent.ts'
import { createRunService } from '../src/services/run-service.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createRegistry } from '../src/registry/agents.ts'
import { executionErrorRun, SECRET_MARKER, successRun } from './helpers/fixtures.ts'
import { hangingQuery, newCapture, replayQuery } from './helpers/replay.ts'

const TOKEN = 'cli-test-token-0123456789abcdef0123'
const capture = newCapture()

let server: Server
let url: string

before(async () => {
  const registry = createRegistry()
  const service = createRunService({
    repo: createInMemoryRunRepository(),
    registry,
    stream: (input) =>
      streamAgent(input, {
        query: input.prompt.includes('HANG')
          ? hangingQuery(successRun.slice(0, 2), capture)
          : input.prompt.includes('BOOM')
            ? replayQuery(executionErrorRun)
            : replayQuery(successRun),
      }),
    log: () => {},
  })
  server = createApiServer({ service, registry, token: TOKEN, log: () => {} })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
)

function harness(env: Record<string, string | undefined> = { AGENT_API_TOKEN: TOKEN, AGENT_API_URL: url }) {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    run: (argv: string[], signal?: AbortSignal) =>
      runCli(argv, env, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, signal),
    text: () => out.join(''),
  }
}

test('streams events live and prints the result', async () => {
  const h = harness()
  const code = await h.run(['planner', 'plan x'])

  assert.equal(code, 0)
  const text = h.text()
  assert.match(text, /\[run\] [\w-]+/)
  assert.match(text, /\[status\] queued/)
  assert.match(text, /\[tool\] Agent/)
  assert.match(text, /\[tool\] Read/)
  assert.match(text, /Plan: step one, step two/)
  assert.match(text, /\[status\] succeeded/)
  assert.match(text, /Final plan text/)
  assert.ok(!text.includes(SECRET_MARKER))
})

test('events arrive before the run is finished (live, not buffered)', async () => {
  const h = harness()
  const controller = new AbortController()
  const running = h.run(['planner', 'HANG live'], controller.signal)

  await new Promise((r) => setTimeout(r, 150))
  assert.match(h.text(), /\[tool\] Agent/, 'events printed while the run is still active')

  controller.abort()
  assert.equal(await running, 130)
})

test('cancelling (Ctrl+C) cancels the run on the server and exits 130', async () => {
  capture.aborted = false
  const h = harness()
  const controller = new AbortController()
  const running = h.run(['planner', 'HANG cancel me'], controller.signal)
  await new Promise((r) => setTimeout(r, 100))

  controller.abort()
  const code = await running

  assert.equal(code, 130)
  assert.match(h.text(), /cancelled/i)
  assert.equal(capture.aborted, true)
})

test('a failed run exits 1 and shows the error', async () => {
  const h = harness()
  const code = await h.run(['planner', 'BOOM'])

  assert.equal(code, 1)
  assert.match(h.text() + h.err.join(''), /error_during_execution/)
})

test('--wait prints only the final result', async () => {
  const h = harness()
  const code = await h.run(['--wait', 'planner', 'plan x'])

  assert.equal(code, 0)
  assert.match(h.text(), /Final plan text/)
  assert.doesNotMatch(h.text(), /\[tool\]/)
})

test('--json prints one JSON object per event', async () => {
  const h = harness()
  const code = await h.run(['--json', 'planner', 'plan x'])

  assert.equal(code, 0)
  const lines = h.text().trim().split('\n')
  for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), line)
  assert.ok(lines.some((l) => JSON.parse(l).type === 'status'))
})

test('--list prints the available agents', async () => {
  const h = harness()
  assert.equal(await h.run(['--list']), 0)
  assert.match(h.text(), /planner/)
})

test('usage errors exit 2 and --help exits 0', async () => {
  const bad = harness()
  assert.equal(await bad.run(['planner']), 2)
  assert.match(bad.err.join(''), /task/i)

  const help = harness()
  assert.equal(await help.run(['--help']), 0)
  assert.match(help.text(), /Usage/)
})

test('a missing token exits 2 with guidance', async () => {
  const h = harness({ AGENT_API_URL: url })
  assert.equal(await h.run(['planner', 'x']), 2)
  assert.match(h.err.join(''), /AGENT_API_TOKEN/)
})

test('refuses to send the token to a non-local server', async () => {
  const h = harness({ AGENT_API_TOKEN: TOKEN, AGENT_API_URL: 'http://evil.example.com' })
  assert.equal(await h.run(['planner', 'x']), 2)
  assert.match(h.err.join(''), /local/i)
})

test('an unreachable server exits 1 with a helpful message', async () => {
  const h = harness({ AGENT_API_TOKEN: TOKEN, AGENT_API_URL: 'http://127.0.0.1:1' })
  assert.equal(await h.run(['planner', 'x']), 1)
  assert.match(h.err.join(''), /sdk:serve/)
})
