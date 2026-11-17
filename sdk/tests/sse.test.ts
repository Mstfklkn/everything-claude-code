import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseSse, type SseMessage } from '../src/client/sse.ts'

const enc = new TextEncoder()

async function* chunks(...parts: Array<string | Uint8Array>): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield typeof part === 'string' ? enc.encode(part) : part
}

async function collect(source: AsyncIterable<Uint8Array>): Promise<SseMessage[]> {
  const out: SseMessage[] = []
  for await (const message of parseSse(source)) out.push(message)
  return out
}

test('parses id, event and data fields', async () => {
  const out = await collect(chunks('id: 1\nevent: status\ndata: {"status":"queued"}\n\n'))
  assert.deepEqual(out, [{ id: '1', event: 'status', data: '{"status":"queued"}' }])
})

test('handles several events in one chunk', async () => {
  const out = await collect(chunks('id: 1\nevent: a\ndata: x\n\nid: 2\nevent: b\ndata: y\n\n'))
  assert.deepEqual(out.map((m) => m.id), ['1', '2'])
})

test('handles events split across chunk boundaries', async () => {
  const out = await collect(chunks('id: 1\neve', 'nt: status\nda', 'ta: hello\n', '\n'))
  assert.deepEqual(out, [{ id: '1', event: 'status', data: 'hello' }])
})

test('does not break multi-byte characters split across chunks', async () => {
  const bytes = enc.encode('event: message\ndata: merhaba dünya\n\n')
  const cut = bytes.indexOf(0xc3) + 1 // between the two bytes of "ü"
  const out = await collect(chunks(bytes.slice(0, cut), bytes.slice(cut)))
  assert.equal(out[0].data, 'merhaba dünya')
})

test('joins multi-line data and ignores comments', async () => {
  const out = await collect(chunks(': keepalive\nevent: m\ndata: line1\ndata: line2\n\n'))
  assert.deepEqual(out, [{ id: undefined, event: 'm', data: 'line1\nline2' }])
})

test('handles CRLF line endings', async () => {
  const out = await collect(chunks('id: 3\r\nevent: s\r\ndata: z\r\n\r\n'))
  assert.deepEqual(out, [{ id: '3', event: 's', data: 'z' }])
})

test('drops an incomplete trailing event', async () => {
  const out = await collect(chunks('id: 1\nevent: s\ndata: ok\n\nid: 2\nevent: s\ndata: partial'))
  assert.equal(out.length, 1)
})
