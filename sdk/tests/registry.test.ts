import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRegistry } from '../src/registry/agents.ts'

const WRITE_TOOLS = ['Write', 'Edit', 'Bash', 'NotebookEdit']

test('registry lists registered agents', () => {
  const reg = createRegistry()
  const names = reg.list().map((a) => a.name)
  assert.ok(names.includes('planner'))
})

test('registry.get returns undefined for unknown agents', () => {
  assert.equal(createRegistry().get('ghost'), undefined)
})

test('registered agents never get write-capable tools', () => {
  for (const spec of createRegistry().list()) {
    const tools = spec.overrides.allowedTools ?? []
    for (const forbidden of WRITE_TOOLS) {
      assert.ok(!tools.includes(forbidden), `${spec.name} must not allow ${forbidden}`)
    }
  }
})

test('buildPrompt embeds the task', () => {
  const spec = createRegistry().get('planner')!
  assert.match(spec.buildPrompt('add caching'), /add caching/)
})
