import { test } from 'node:test'
import assert from 'node:assert/strict'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildOptions, selectSubagents, validateRunInput } from '../src/lib/run-agent.ts'
import { DEFAULT_OPTIONS } from '../src/config/defaults.ts'

test('validateRunInput accepts a non-empty prompt', () => {
  assert.deepEqual(validateRunInput({ prompt: 'hello' }), { prompt: 'hello' })
})

test('validateRunInput rejects empty or non-string prompts', () => {
  assert.throws(() => validateRunInput({ prompt: '   ' }), /prompt/)
  assert.throws(() => validateRunInput({ prompt: 42 }), /prompt/)
  assert.throws(() => validateRunInput(null), /input/i)
})

test('buildOptions merges overrides without mutating defaults', () => {
  const before = JSON.stringify(DEFAULT_OPTIONS)

  const options = buildOptions({ allowedTools: ['Bash'], maxTurns: 3 })

  assert.deepEqual(options.allowedTools, ['Bash'])
  assert.equal(options.maxTurns, 3)
  assert.equal(options.permissionMode, DEFAULT_OPTIONS.permissionMode)
  assert.equal(JSON.stringify(DEFAULT_OPTIONS), before)
})

test('DEFAULT_OPTIONS is frozen and read-only by default', () => {
  assert.ok(Object.isFrozen(DEFAULT_OPTIONS))
  assert.deepEqual([...DEFAULT_OPTIONS.allowedTools], ['Read', 'Grep', 'Glob'])
})

test('buildOptions installs the path guard on every tool', () => {
  const options = buildOptions()
  const matchers = options.hooks?.PreToolUse ?? []

  assert.equal(matchers.length, 1)
  assert.equal(matchers[0].matcher, '.*')
  assert.equal(matchers[0].hooks.length, 1)
})

test('buildOptions restricts the tools the model can see, not just auto-approves', () => {
  const options = buildOptions({ allowedTools: ['Read', 'Grep'] })

  assert.deepEqual(options.tools, ['Read', 'Grep'])
  for (const tool of ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch']) {
    assert.ok(options.disallowedTools?.includes(tool), `${tool} must be disallowed`)
  }
})

test('buildOptions isolates the run from user/project settings, plugins and MCP', () => {
  const options = buildOptions()

  assert.deepEqual(options.settingSources, [])
  assert.equal(options.strictMcpConfig, true)
  assert.deepEqual(options.mcpServers, {})
  assert.deepEqual(options.plugins, [])
})

test('buildOptions does not pass the API token to the agent process', () => {
  const previous = process.env.AGENT_API_TOKEN
  process.env.AGENT_API_TOKEN = 'secret-token-value-0123456789abcdef'
  try {
    const env = buildOptions().env ?? {}
    assert.equal('AGENT_API_TOKEN' in env, false)
    assert.ok('PATH' in env, 'other variables are preserved')
  } finally {
    if (previous === undefined) delete process.env.AGENT_API_TOKEN
    else process.env.AGENT_API_TOKEN = previous
  }
})

test('buildOptions loads only the requested subagents', () => {
  assert.deepEqual(Object.keys(buildOptions().agents ?? {}), ['planner'])
  assert.deepEqual(Object.keys(buildOptions({ subagents: ['architect'] }).agents ?? {}), ['architect'])
  assert.throws(() => buildOptions({ subagents: ['ghost'] }), /ghost/)
})

test('buildOptions sets a spend cap per run', () => {
  assert.equal(typeof buildOptions().maxBudgetUsd, 'number')
})

test('selectSubagents reads only the requested files, so a broken draft elsewhere cannot fail a run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-'))
  try {
    const good = (name: string, tools = 'Read') => `---\nname: ${name}\ndescription: Does ${name} work well.\ntools: ${tools}\n---\n\nYou are ${name}.\n`
    fs.writeFileSync(path.join(dir, 'planner.md'), good('planner', 'Read, Bash'))
    fs.writeFileSync(path.join(dir, 'draft.md'), '---\nname: draft\n---\nno description')
    fs.writeFileSync(path.join(dir, 'zz.md'), good('planner'))

    assert.deepEqual(selectSubagents([], dir), {})
    const picked = selectSubagents(['planner'], dir)
    assert.deepEqual(picked.planner.tools, ['Read'], 'clamped to read-only tools')
    assert.match(picked.planner.prompt, /You are planner/)
    assert.throws(() => selectSubagents(['zz'], dir), /declares the name "planner"/)
    assert.throws(() => selectSubagents(['draft'], dir), /description/)
    assert.throws(() => selectSubagents(['ghost'], dir), /Unknown subagent/)
    assert.throws(() => selectSubagents(['../planner'], dir), /Unknown subagent/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
