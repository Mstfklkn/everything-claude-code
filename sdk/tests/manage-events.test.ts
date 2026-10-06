import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { ClientError, type AgentClient } from '../src/client/client.ts'
import type { ClientEvent } from '../src/client/format.ts'
import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createRegistry } from '../src/registry/agents.ts'
import type { Run } from '../src/repositories/run-repo.ts'

const TOKEN = 'events-test-token-0123456789abcdef01'
const RUN: Run = { id: 'run-1', agent: 'planner', task: 't', status: 'running', createdAt: 1 }

const EVENTS: readonly ClientEvent[] = [
  { seq: 1, type: 'status', data: { status: 'running' } },
  { seq: 2, type: 'message', data: { kind: 'tool', name: 'Read' } },
  { seq: 3, type: 'message', data: { kind: 'text', text: 'Plan:\u001b[31m one\u0000' } },
  { seq: 4, type: 'status', data: { status: 'succeeded' } },
]

let root: string
let server: Server
let base: string
let streamFailure: Error | undefined
let upstreamAborted = false
let hang = false

const fakeClient: AgentClient = {
  listAgents: async () => [],
  startRun: async () => RUN,
  listRuns: async () => [],
  getRun: async (id) => {
    if (id === 'missing') throw new ClientError(404, 'Run not found')
    return RUN
  },
  cancelRun: async () => RUN,
  streamEvents: async function* (_id, signal) {
    if (hang) {
      yield EVENTS[0]
      await new Promise<void>((resolve) => signal?.addEventListener('abort', () => { upstreamAborted = true; resolve() }))
      return
    }
    for (const event of EVENTS) yield event
    if (streamFailure) throw streamFailure
  },
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-events-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  server = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }),
    registry: createRegistry(),
    client: fakeClient,
    token: TOKEN,
    log: () => {},
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})

const auth = { authorization: `Bearer ${TOKEN}` }

interface Parsed { event: string; data: { line: string; status?: string } }

function parse(body: string): Parsed[] {
  return body.split('\n\n').filter(Boolean).map((block) => {
    const lines = block.split('\n')
    return {
      event: lines.find((l) => l.startsWith('event: '))?.slice(7) ?? '',
      data: JSON.parse(lines.find((l) => l.startsWith('data: '))?.slice(6) ?? '{}'),
    }
  })
}

test('streams every run event as a ready-made terminal line', async () => {
  streamFailure = undefined
  const res = await fetch(base + '/api/runs/run-1/events', { headers: auth })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
  const events = parse(await res.text())
  assert.deepEqual(events.map((e) => e.data.line), ['[status] running', '[tool] Read', '[text]\nPlan:[31m one', '[status] succeeded'])
  assert.deepEqual(events.map((e) => e.data.status), ['running', undefined, undefined, 'succeeded'])
})

test('needs the token', async () => {
  assert.equal((await fetch(base + '/api/runs/run-1/events')).status, 401)
})

test('an unknown run is a plain 404 before any stream starts', async () => {
  const res = await fetch(base + '/api/runs/missing/events', { headers: auth })
  assert.equal(res.status, 404)
  assert.match(res.headers.get('content-type') ?? '', /json/)
})

test('a stream that fails midway ends with an error line and no leaked details', async () => {
  streamFailure = new Error('secret /Users/x/.env')
  const events = parse(await (await fetch(base + '/api/runs/run-1/events', { headers: auth })).text())
  const last = events[events.length - 1].data.line
  assert.match(last, /^\[error\]/)
  assert.doesNotMatch(last, /secret/)

  streamFailure = new ClientError(0, 'Cannot reach http://127.0.0.1:8787. Is the server running? Start it with: npm run sdk:serve')
  const again = parse(await (await fetch(base + '/api/runs/run-1/events', { headers: auth })).text())
  assert.match(again[again.length - 1].data.line, /npm run sdk:serve/)
  streamFailure = undefined
})

test('closing the browser connection stops the upstream stream but not the run', async () => {
  hang = true
  upstreamAborted = false
  const controller = new AbortController()
  const res = await fetch(base + '/api/runs/run-1/events', { headers: auth, signal: controller.signal })
  const reader = res.body!.getReader()
  await reader.read()
  controller.abort()
  for (let i = 0; i < 50 && !upstreamAborted; i += 1) await new Promise((r) => setTimeout(r, 20))
  hang = false
  assert.equal(upstreamAborted, true)
})
