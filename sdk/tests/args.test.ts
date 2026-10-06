import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseArgs } from '../src/client/args.ts'

test('parses agent and task', () => {
  assert.deepEqual(parseArgs(['planner', 'add', 'caching']), {
    kind: 'run',
    agent: 'planner',
    task: 'add caching',
    wait: false,
    json: false,
    url: undefined,
  })
})

test('parses flags in any position', () => {
  const parsed = parseArgs(['--wait', 'planner', 'do it', '--json', '--url=http://127.0.0.1:9000'])
  assert.deepEqual(parsed, {
    kind: 'run',
    agent: 'planner',
    task: 'do it',
    wait: true,
    json: true,
    url: 'http://127.0.0.1:9000',
  })
})

test('supports --url with a separate value', () => {
  const parsed = parseArgs(['planner', 'x', '--url', 'http://localhost:1'])
  assert.equal(parsed.kind === 'run' && parsed.url, 'http://localhost:1')
})

test('list and help commands', () => {
  assert.deepEqual(parseArgs(['--list']), { kind: 'list', json: false, url: undefined })
  assert.deepEqual(parseArgs(['--help']), { kind: 'help' })
  assert.deepEqual(parseArgs([]), { kind: 'help' })
})

test('rejects a missing task, unknown flags and a dangling --url', () => {
  assert.throws(() => parseArgs(['planner']), /task/i)
  assert.throws(() => parseArgs(['planner', 'x', '--nope']), /unknown option/i)
  assert.throws(() => parseArgs(['planner', 'x', '--url']), /--url/)
})
