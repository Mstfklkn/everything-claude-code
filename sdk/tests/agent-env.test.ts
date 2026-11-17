import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildOptions } from '../src/lib/run-agent.ts'

test('agents do not inherit the API token or any service key except their own model key', () => {
  const names = ['AGENT_API_TOKEN', 'PERPLEXITY_API_KEY', 'BRAVE_API_KEY', 'ANTHROPIC_API_KEY', 'PATH', 'HARMLESS']
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  try {
    for (const name of names) process.env[name] = `value-of-${name}`
    const env = buildOptions().env ?? {}
    assert.equal(env.AGENT_API_TOKEN, undefined)
    assert.equal(env.PERPLEXITY_API_KEY, undefined)
    assert.equal(env.BRAVE_API_KEY, undefined)
    assert.equal(env.ANTHROPIC_API_KEY, 'value-of-ANTHROPIC_API_KEY')
    assert.equal(env.HARMLESS, 'value-of-HARMLESS')
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
