import { test } from 'node:test'
import assert from 'node:assert/strict'

import { summarizeMessage } from '../src/lib/messages.ts'

test('summarizeMessage extracts text blocks from assistant messages', () => {
  const out = summarizeMessage({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'hello' }] },
  } as never)

  assert.deepEqual(out, [{ kind: 'text', text: 'hello' }])
})

test('summarizeMessage reports tool_use blocks by name', () => {
  const out = summarizeMessage({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'looking' },
        { type: 'tool_use', name: 'Read', input: { file_path: '/secret' } },
      ],
    },
  } as never)

  assert.deepEqual(out, [
    { kind: 'text', text: 'looking' },
    { kind: 'tool', name: 'Read' },
  ])
})

test('summarizeMessage maps a success result', () => {
  const out = summarizeMessage({
    type: 'result',
    subtype: 'success',
    result: 'done',
  } as never)

  assert.deepEqual(out, [{ kind: 'result', ok: true, text: 'done' }])
})

test('summarizeMessage maps an error result', () => {
  const out = summarizeMessage({
    type: 'result',
    subtype: 'error_max_turns',
  } as never)

  assert.deepEqual(out, [
    { kind: 'result', ok: false, text: 'Agent stopped: error_max_turns' },
  ])
})

test('summarizeMessage ignores unrelated message types', () => {
  assert.deepEqual(summarizeMessage({ type: 'system' } as never), [])
})
