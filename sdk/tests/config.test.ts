import { test } from 'node:test'
import assert from 'node:assert/strict'

import { readConfig } from '../src/server/config.ts'

const TOKEN = 'a'.repeat(32)

test('readConfig accepts a strong token and defaults the port', () => {
  assert.deepEqual(readConfig({ AGENT_API_TOKEN: TOKEN }), { token: TOKEN, port: 8787 })
})

test('readConfig rejects missing and short tokens', () => {
  assert.throws(() => readConfig({}), /AGENT_API_TOKEN/)
  assert.throws(() => readConfig({ AGENT_API_TOKEN: 'short' }), /at least 32/)
})

test('readConfig validates the port', () => {
  assert.equal(readConfig({ AGENT_API_TOKEN: TOKEN, AGENT_API_PORT: '9000' }).port, 9000)
  assert.throws(() => readConfig({ AGENT_API_TOKEN: TOKEN, AGENT_API_PORT: '0' }), /AGENT_API_PORT/)
  assert.throws(() => readConfig({ AGENT_API_TOKEN: TOKEN, AGENT_API_PORT: 'abc' }), /AGENT_API_PORT/)
})
