import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { delegateProblems } from '../src/generator/lint.ts'
import { BUILTIN_SUBAGENTS, isBuiltinSubagent } from '../src/generator/spec.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'

let dir: string
const write = (name: string, extra = '') =>
  fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${name} does its own job well. Use when needed.\ntools: Read, Grep, Glob\n${extra}---\n\nYou are ${name}.\n`)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'builtin-delegates-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('the three Claude Code built-ins are known delegates with their real subagent types', () => {
  assert.deepEqual(BUILTIN_SUBAGENTS, { 'builtin-explore': 'Explore', 'builtin-general-purpose': 'general-purpose', 'builtin-plan': 'Plan' })
  assert.ok(isBuiltinSubagent('builtin-explore'))
  assert.ok(!isBuiltinSubagent('planner'))
  assert.ok(!isBuiltinSubagent('toString'))
})

test('a built-in is a valid delegate without a file; an unknown builtin-* name is not', () => {
  assert.deepEqual(delegateProblems('board', ['builtin-explore', 'builtin-plan'], []), [])
  assert.match(delegateProblems('board', ['builtin-nope'], [])[0], /Unknown delegate/)
})

test('an orchestrator may mix file agents and built-ins; only the files are loaded as subagents', () => {
  write('planner')
  write('board', 'delegates: planner, builtin-explore\n')
  const spec = createDiskRegistry({ agentsDir: dir }).get('board')
  assert.ok(spec)
  assert.deepEqual(spec.orchestrates, ['planner', 'builtin-explore'])
  assert.deepEqual(spec.overrides.subagents, ['planner'])
  assert.equal(spec.weight, 2)
})

test('the prompt tells the orchestrator the real subagent type of a built-in', () => {
  write('planner')
  write('board', 'delegates: planner, builtin-explore\n')
  const prompt = createDiskRegistry({ agentsDir: dir }).get('board')?.buildPrompt('look around') ?? ''
  assert.match(prompt, /- planner: /)
  assert.match(prompt, /- builtin-explore \(subagent_type "Explore"\): /)
})

test('an agent whose only delegates are built-ins is still an orchestrator', () => {
  write('scout', 'delegates: builtin-plan\n')
  const spec = createDiskRegistry({ agentsDir: dir }).get('scout')
  assert.deepEqual(spec?.orchestrates, ['builtin-plan'])
  assert.deepEqual(spec?.overrides.subagents, [])
})

test('a built-in listed twice counts once', () => {
  write('scout', 'delegates: builtin-plan, builtin-plan\n')
  assert.deepEqual(createDiskRegistry({ agentsDir: dir }).get('scout')?.orchestrates, ['builtin-plan'])
})

// ---- reserved names ---------------------------------------------------------------------

import { validateSpec } from '../src/generator/spec.ts'

const spec = (name: string) => validateSpec({ name, description: 'Does a careful job. Use when asked.', role: 'a careful helper' })

test('agent names that would shadow a built-in are refused', () => {
  for (const name of ['builtin-explore', 'builtin-anything', 'general-purpose']) {
    const result = spec(name)
    assert.ok(!result.ok, name)
    if (!result.ok) assert.match(result.errors.join(' '), /reserved/i)
  }
})

test('ordinary names, including ones that merely contain a built-in word, are fine', () => {
  for (const name of ['planner', 'explorer', 'plan-checker', 'general']) assert.ok(spec(name).ok, name)
})
