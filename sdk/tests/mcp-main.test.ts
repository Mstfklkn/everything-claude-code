import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const MAIN = new URL('../src/mcp/main.ts', import.meta.url).pathname
const TOKEN = 'mcp-main-test-token-0123456789abcdef'

function runMain(env: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', MAIN], {
    env: { PATH: process.env.PATH ?? '', ...env },
    input: '',
    encoding: 'utf8',
    timeout: 20_000,
  })
}

test('exits with 2 and says why when the token is missing', () => {
  const result = runMain({})
  assert.equal(result.status, 2)
  assert.match(result.stderr, /AGENT_API_TOKEN is not set/)
  assert.equal(result.stdout, '')
})

test('refuses a non-local API URL and never prints the token', () => {
  const result = runMain({ AGENT_API_TOKEN: TOKEN, AGENT_API_URL: 'http://example.com:8787' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /non-local server/)
  assert.doesNotMatch(result.stderr + result.stdout, new RegExp(TOKEN))
})
