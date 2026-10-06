import { test } from 'node:test'
import assert from 'node:assert/strict'

import { runAgent, streamAgent } from '../src/lib/run-agent.ts'
import type { AgentMessage } from '../src/lib/messages.ts'
import {
  executionErrorRun,
  maxTurnsRun,
  noResultRun,
  SECRET_MARKER,
  successRun,
  THINKING_MARKER,
} from './helpers/fixtures.ts'
import { hangingQuery, newCapture, replayQuery } from './helpers/replay.ts'

async function collect(source: AsyncIterable<AgentMessage>): Promise<AgentMessage[]> {
  const out: AgentMessage[] = []
  for await (const message of source) out.push(message)
  return out
}

test('streamAgent maps a full run to client-safe messages', async () => {
  const out = await collect(streamAgent({ prompt: 'plan it' }, { query: replayQuery(successRun) }))

  assert.deepEqual(out, [
    { kind: 'tool', name: 'Agent' },
    { kind: 'tool', name: 'Read' },
    { kind: 'text', text: 'Plan: step one, step two' },
    { kind: 'result', ok: true, text: 'Final plan text' },
  ])
})

test('tool inputs, tool results and thinking never reach clients', async () => {
  const serialized = JSON.stringify(
    await collect(streamAgent({ prompt: 'plan it' }, { query: replayQuery(successRun) })),
  )

  assert.ok(!serialized.includes(SECRET_MARKER))
  assert.ok(!serialized.includes(THINKING_MARKER))
})

test('error results become failed result messages', async () => {
  const [, ...turns] = await collect(streamAgent({ prompt: 'x' }, { query: replayQuery(maxTurnsRun) }))
  assert.deepEqual(turns.at(-1), { kind: 'result', ok: false, text: 'Agent stopped: error_max_turns' })

  const exec = await collect(streamAgent({ prompt: 'x' }, { query: replayQuery(executionErrorRun) }))
  assert.deepEqual(exec, [{ kind: 'result', ok: false, text: 'Agent stopped: error_during_execution' }])
})

test('streamAgent rejects empty prompts before querying', async () => {
  const capture = newCapture()
  await assert.rejects(
    collect(streamAgent({ prompt: '  ' }, { query: replayQuery(successRun, capture) })),
    /prompt/,
  )
  assert.equal(capture.params, undefined)
})

test('the sandbox options reach the SDK call', async () => {
  const capture = newCapture()
  await collect(
    streamAgent(
      { prompt: 'x', overrides: { allowedTools: ['Agent', 'Read'], subagents: ['planner'] } },
      { query: replayQuery(successRun, capture) },
    ),
  )
  const options = capture.params!.options!

  assert.equal(capture.params!.prompt, 'x')
  assert.deepEqual(options.tools, ['Agent', 'Read'])
  assert.ok(options.disallowedTools?.includes('Bash'))
  assert.deepEqual(options.settingSources, [])
  assert.deepEqual(Object.keys(options.agents ?? {}), ['planner'])
  assert.ok(options.abortController instanceof AbortController)
})

test('the installed hook denies escaping reads and unknown tools', async () => {
  const capture = newCapture()
  await collect(streamAgent({ prompt: 'x' }, { query: replayQuery(successRun, capture) }))
  const guard = capture.params!.options!.hooks!.PreToolUse![0].hooks[0]
  const signal = new AbortController().signal
  const call = (tool_name: string, tool_input: unknown) =>
    guard({ hook_event_name: 'PreToolUse', tool_name, tool_input } as never, 'id', { signal })

  const read = (await call('Read', { file_path: '/etc/passwd' })) as any
  const bash = (await call('Bash', { command: 'env' })) as any

  assert.equal(read.hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(bash.hookSpecificOutput.permissionDecision, 'deny')
})

test('aborting the signal aborts the underlying query and ends the stream', async () => {
  const capture = newCapture()
  const controller = new AbortController()
  const seen: AgentMessage[] = []

  const run = (async () => {
    for await (const message of streamAgent(
      { prompt: 'x', signal: controller.signal },
      { query: hangingQuery(successRun.slice(0, 2), capture) },
    )) {
      seen.push(message)
    }
  })()

  await new Promise((r) => setTimeout(r, 20))
  controller.abort()
  await run

  assert.equal(capture.aborted, true)
  assert.deepEqual(seen, [{ kind: 'tool', name: 'Agent' }])
})

test('a signal that is already aborted stops the query immediately', async () => {
  const capture = newCapture()
  const controller = new AbortController()
  controller.abort()

  await collect(streamAgent({ prompt: 'x', signal: controller.signal }, { query: hangingQuery([], capture) }))

  assert.equal(capture.aborted, true)
})

test('runAgent returns the final result text', async () => {
  assert.equal(await runAgent({ prompt: 'x' }, {}, { query: replayQuery(successRun) }), 'Final plan text')
})

test('runAgent turns failed and missing results into errors', async () => {
  await assert.rejects(
    runAgent({ prompt: 'x' }, {}, { query: replayQuery(maxTurnsRun) }),
    /Agent run failed: Agent stopped: error_max_turns/,
  )
  await assert.rejects(
    runAgent({ prompt: 'x' }, {}, { query: replayQuery(noResultRun) }),
    /finished without a result/,
  )
})
