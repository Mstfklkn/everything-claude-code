import { test } from 'node:test'
import assert from 'node:assert/strict'

import { validateCommandSpec } from '../src/generator/doc-spec.ts'
import { lintAgentFile, lintSpec } from '../src/generator/lint.ts'
import { renderAgent } from '../src/generator/render.ts'
import { isKnownTool, isRiskyTool, isValidModel, validateSpec } from '../src/generator/spec.ts'
import { parseAgentMarkdown } from '../src/subagents/load-md.ts'

const base = {
  name: 'api-reviewer',
  description: 'Reviews REST API designs. Use PROACTIVELY when a new endpoint is added.',
  role: 'a senior API design reviewer',
  process: ['Read the routes'],
}

function ok(extra: Record<string, unknown> = {}) {
  const result = validateSpec({ ...base, ...extra })
  assert.equal(result.ok, true, result.ok ? '' : result.errors.join('; '))
  return result.ok ? result.value : (undefined as never)
}

function errors(extra: Record<string, unknown>): string {
  const result = validateSpec({ ...base, ...extra })
  assert.equal(result.ok, false, 'expected validation to fail')
  return result.ok ? '' : result.errors.join('; ')
}

const strict = { allowRiskyTools: false, existingNames: [] as string[] }

test('default output is unchanged: no new frontmatter keys', () => {
  const text = renderAgent(ok())
  for (const key of ['disallowedTools', 'maxTurns', 'skills', 'effort']) assert.ok(!text.includes(`${key}:`), key)
})

test('new optional fields are validated and normalised', () => {
  const spec = ok({ disallowedTools: ['Bash'], maxTurns: 12, skills: ['tdd-workflow'], effort: 'high' })
  assert.deepEqual(spec.disallowedTools, ['Bash'])
  assert.equal(spec.maxTurns, 12)
  assert.deepEqual(spec.skills, ['tdd-workflow'])
  assert.equal(spec.effort, 'high')
})

test('invalid values for the new fields are rejected together', () => {
  assert.match(errors({ maxTurns: 0 }), /maxTurns/)
  assert.match(errors({ maxTurns: 1.5 }), /maxTurns/)
  assert.match(errors({ maxTurns: '5' }), /maxTurns/)
  assert.match(errors({ effort: 'extreme' }), /effort/)
  assert.match(errors({ disallowedTools: ['Nope'] }), /Unknown tool: Nope/)
  assert.match(errors({ skills: ['Bad Name'] }), /skills/)
})

test('new fields render to frontmatter and round-trip through the loader', () => {
  const text = renderAgent(ok({ disallowedTools: ['WebFetch'], maxTurns: 8, skills: ['a-skill', 'b-skill'], effort: 'low' }))
  assert.match(text, /\ndisallowedTools: WebFetch\n/)
  assert.match(text, /\nmaxTurns: 8\n/)
  assert.match(text, /\nskills: a-skill, b-skill\n/)
  assert.match(text, /\neffort: low\n/)

  const { definition } = parseAgentMarkdown(text)
  assert.deepEqual(definition.disallowedTools, ['WebFetch'])
  assert.equal(definition.maxTurns, 8)
  assert.deepEqual(definition.skills, ['a-skill', 'b-skill'])
  assert.equal(definition.effort, 'low')
})

test('the loader ignores unusable values instead of passing them on', () => {
  const { definition } = parseAgentMarkdown('---\nname: x\ndescription: d\nmaxTurns: lots\neffort: extreme\n---\nbody\n')
  assert.equal(definition.maxTurns, undefined)
  assert.equal(definition.effort, undefined)
})

test('models: aliases and full claude ids are valid, other text is not', () => {
  for (const model of ['fable', 'sonnet', 'claude-opus-5-5', 'claude-haiku-4-5-20251001']) assert.ok(isValidModel(model), model)
  for (const model of ['gpt-4', 'claude-', 'claude-x y', '']) assert.ok(!isValidModel(model), model)
  assert.equal(ok({ model: 'claude-sonnet-5-5' }).model, 'claude-sonnet-5-5')
  assert.match(errors({ model: 'gpt-4' }), /model/)
})

test('commands accept full claude model ids too', () => {
  const result = validateCommandSpec({ name: 'x-cmd', description: 'does x', purpose: 'p', model: 'claude-opus-5-5' })
  assert.equal(result.ok, true)
})

test('mcp tools are known and count as risky; unknown names are still rejected', () => {
  assert.ok(isKnownTool('mcp__github__create_issue'))
  assert.ok(isKnownTool('mcp__github'))
  assert.ok(!isKnownTool('mcp__'))
  assert.ok(!isKnownTool('mcp__a b'))
  assert.ok(isRiskyTool('mcp__github__create_issue'))
  assert.ok(isRiskyTool('Bash(git:*)'))
  assert.ok(!isRiskyTool('Read'))

  const spec = ok({ tools: ['Read', 'mcp__github__create_issue'] })
  assert.match(lintSpec(spec, strict).errors.join(' '), /mcp__github__create_issue/)
})

test('file lint accepts the new fields and flags bad ones', () => {
  const good = renderAgent(ok({ maxTurns: 5, effort: 'max', disallowedTools: ['Bash'] }))
  assert.deepEqual(lintAgentFile('api-reviewer', good).errors, [])

  const bad = good.replace('maxTurns: 5', 'maxTurns: lots').replace('effort: max', 'effort: extreme')
  const joined = lintAgentFile('api-reviewer', bad).errors.join(' ')
  assert.match(joined, /maxTurns/)
  assert.match(joined, /effort/)
})

test('file lint accepts a full claude model id', () => {
  const text = renderAgent(ok({ model: 'claude-opus-5-5' }))
  assert.deepEqual(lintAgentFile('api-reviewer', text).errors, [])
})
