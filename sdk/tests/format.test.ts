import { test } from 'node:test'
import assert from 'node:assert/strict'

import { formatEvent } from '../src/client/format.ts'

const event = (type: 'status' | 'message', data: Record<string, unknown>) => ({ seq: 1, type, data })

test('formats status events', () => {
  assert.equal(formatEvent(event('status', { status: 'running' })), '[status] running')
})

test('includes the error on failed status events', () => {
  assert.equal(
    formatEvent(event('status', { status: 'failed', error: 'Run timed out after 5ms' })),
    '[status] failed - Run timed out after 5ms',
  )
})

test('formats tool and text messages', () => {
  assert.equal(formatEvent(event('message', { kind: 'tool', name: 'Read' })), '[tool] Read')
  assert.equal(formatEvent(event('message', { kind: 'text', text: 'hello\nworld' })), '[text]\nhello\nworld')
})

test('falls back to compact JSON for unknown shapes', () => {
  assert.equal(formatEvent(event('message', { kind: 'mystery', x: 1 })), '[message] {"kind":"mystery","x":1}')
})

test('strips terminal control characters from model output', () => {
  const out = formatEvent(event('message', { kind: 'text', text: 'ok\u001b[2Jbad\u0007' }))
  assert.ok(!out.includes('\u001b'))
  assert.ok(!out.includes('\u0007'))
})
