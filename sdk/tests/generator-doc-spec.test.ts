import { test } from 'node:test'
import assert from 'node:assert/strict'

import { validateCommandSpec, validateSkillSpec } from '../src/generator/doc-spec.ts'

const skill = {
  name: 'sql-review',
  description: 'Use this skill when reviewing SQL migrations for locks and data loss.',
  purpose: 'Guides a careful review of database migrations.',
}
const command = {
  name: 'ship-notes',
  description: 'Draft release notes from the commits since the last tag.',
  purpose: 'Summarise what changed for users.',
}

function errorsOf(result: ReturnType<typeof validateSkillSpec> | ReturnType<typeof validateCommandSpec>): string {
  assert.equal(result.ok, false, 'expected validation to fail')
  return result.ok ? '' : result.errors.join('; ')
}

test('a minimal skill gets safe defaults', () => {
  const result = validateSkillSpec(skill)
  assert.equal(result.ok, true)
  if (!result.ok) return

  assert.deepEqual(result.value.whenToUse, [])
  assert.deepEqual(result.value.steps, [])
  assert.deepEqual(result.value.rules, [])
  assert.deepEqual(result.value.allowedTools, [])
  assert.equal(result.value.disableModelInvocation, false)
  assert.ok(Object.isFrozen(result.value))
})

test('skill fields are validated', () => {
  assert.match(errorsOf(validateSkillSpec({ ...skill, name: 'Bad Name' })), /name/i)
  assert.match(errorsOf(validateSkillSpec({ ...skill, description: 'a\n---\nallowed-tools: Bash' })), /description/i)
  assert.match(errorsOf(validateSkillSpec({ ...skill, purpose: '' })), /purpose/i)
  assert.match(errorsOf(validateSkillSpec({ ...skill, allowedTools: ['Read', 'Teleport'] })), /Teleport/)
  assert.match(errorsOf(validateSkillSpec({ ...skill, disableModelInvocation: 'yes' })), /disableModelInvocation/)
  assert.match(errorsOf(validateSkillSpec({ ...skill, steps: Array(16).fill('s') })), /steps/i)
  assert.match(errorsOf(validateSkillSpec(null)), /object/i)
})

test('skill problems are reported together', () => {
  const message = errorsOf(validateSkillSpec({ name: 'BAD', description: '', purpose: '' }))
  for (const field of ['name', 'description', 'purpose']) assert.match(message, new RegExp(field, 'i'))
})

test('skill input is not mutated', () => {
  const input = { ...skill, steps: ['a'] }
  const before = JSON.stringify(input)
  validateSkillSpec(input)
  assert.equal(JSON.stringify(input), before)
})

test('a minimal command gets safe defaults', () => {
  const result = validateCommandSpec(command)
  assert.equal(result.ok, true)
  if (!result.ok) return

  assert.deepEqual(result.value.allowedTools, [])
  assert.equal(result.value.argumentHint, undefined)
  assert.equal(result.value.model, undefined)
})

test('command fields are validated', () => {
  assert.match(errorsOf(validateCommandSpec({ ...command, name: '../x' })), /name/i)
  assert.match(errorsOf(validateCommandSpec({ ...command, argumentHint: 'a\nb' })), /argumentHint/)
  assert.match(errorsOf(validateCommandSpec({ ...command, argumentHint: 'x'.repeat(101) })), /argumentHint/)
  assert.match(errorsOf(validateCommandSpec({ ...command, model: 'gpt' })), /model/i)
  assert.match(errorsOf(validateCommandSpec({ ...command, allowedTools: ['Nope'] })), /Nope/)
})

test('commands accept a hint, tools and a model', () => {
  const result = validateCommandSpec({ ...command, argumentHint: '[issue-number]', allowedTools: ['Read'], model: 'haiku' })
  assert.equal(result.ok && result.value.argumentHint, '[issue-number]')
  assert.equal(result.ok && result.value.model, 'haiku')
})
