import { test } from 'node:test'
import assert from 'node:assert/strict'

import { extractJson, parsePlan, MAX_TASKS } from '../src/teams/plan.ts'
import type { Team } from '../src/teams/types.ts'

const team: Team = {
  name: 'core',
  description: 'core team',
  leader: 'project-manager',
  members: ['architect', 'code-reviewer'],
}

const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Task ${id}`,
  agent: 'architect',
  instructions: 'Look at the code and report.',
  dependsOn: [],
  ...extra,
})

const plan = (tasks: unknown[]) => JSON.stringify({ summary: 'S', tasks })

test('extractJson reads a fenced json block', () => {
  assert.equal(extractJson('intro\n```json\n{"a":1}\n```\nbye'), '{"a":1}')
})

test('extractJson falls back to the outermost braces', () => {
  assert.equal(extractJson('here: {"a":{"b":2}} done'), '{"a":{"b":2}}')
})

test('extractJson returns undefined without json', () => {
  assert.equal(extractJson('no braces here'), undefined)
})

test('parsePlan accepts a valid plan', () => {
  const result = parsePlan(plan([task('a'), task('b', { dependsOn: ['a'], agent: 'code-reviewer' })]), team)
  assert.ok(result.ok)
  assert.equal(result.plan.tasks.length, 2)
  assert.equal(result.plan.summary, 'S')
})

test('parsePlan rejects text without json', () => {
  const result = parsePlan('sorry, cannot', team)
  assert.ok(!result.ok)
})

test('parsePlan rejects an agent outside the team', () => {
  const result = parsePlan(plan([task('a', { agent: 'ghost' })]), team)
  assert.ok(!result.ok)
  assert.match(result.errors.join(' '), /ghost/)
})

test('parsePlan rejects duplicate ids', () => {
  const result = parsePlan(plan([task('a'), task('a')]), team)
  assert.ok(!result.ok)
  assert.match(result.errors.join(' '), /duplicate/i)
})

test('parsePlan rejects unknown and self dependencies', () => {
  assert.ok(!parsePlan(plan([task('a', { dependsOn: ['zzz'] })]), team).ok)
  assert.ok(!parsePlan(plan([task('a', { dependsOn: ['a'] })]), team).ok)
})

test('parsePlan rejects a dependency cycle', () => {
  const result = parsePlan(plan([task('a', { dependsOn: ['b'] }), task('b', { dependsOn: ['a'] })]), team)
  assert.ok(!result.ok)
  assert.match(result.errors.join(' '), /cycle/i)
})

test('parsePlan rejects empty and oversized plans', () => {
  assert.ok(!parsePlan(plan([]), team).ok)
  const many = Array.from({ length: MAX_TASKS + 1 }, (_, i) => task(`t${i}`))
  assert.ok(!parsePlan(plan(many), team).ok)
})

test('parsePlan rejects unsafe task ids', () => {
  assert.ok(!parsePlan(plan([task('../x')]), team).ok)
})

test('parsePlan rejects control characters in titles and strips them from text', () => {
  assert.ok(!parsePlan(plan([task('a', { title: 'bad\u001b[2Jtitle' })]), team).ok)
  const result = parsePlan(plan([task('a', { instructions: 'ok\u001b[2J\ttext' })]), team)
  assert.ok(result.ok)
  assert.equal(result.plan.tasks[0].instructions, 'ok?[2J\ttext')
})
