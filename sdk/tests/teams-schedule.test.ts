import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyPatch, isFinished, readyTasks, skipBlocked } from '../src/teams/schedule.ts'
import type { TaskState } from '../src/teams/types.ts'

const t = (id: string, status: TaskState['status'], dependsOn: string[] = []): TaskState => ({
  id,
  title: id,
  agent: 'architect',
  instructions: 'x',
  dependsOn,
  status,
  attempts: 0,
})

test('readyTasks returns pending tasks whose dependencies are done', () => {
  const tasks = [t('a', 'done'), t('b', 'pending', ['a']), t('c', 'pending', ['b']), t('d', 'pending')]
  assert.deepEqual(readyTasks(tasks).map((x) => x.id), ['b', 'd'])
})

test('skipBlocked skips tasks behind a failed or skipped one, transitively', () => {
  const tasks = [t('a', 'failed'), t('b', 'pending', ['a']), t('c', 'pending', ['b']), t('d', 'pending')]
  const next = skipBlocked(tasks)
  assert.deepEqual(next.map((x) => x.status), ['failed', 'skipped', 'skipped', 'pending'])
})

test('applyPatch returns new objects and leaves the input alone', () => {
  const tasks = [t('a', 'pending')]
  const next = applyPatch(tasks, 'a', { status: 'running' })
  assert.equal(tasks[0].status, 'pending')
  assert.equal(next[0].status, 'running')
  assert.notEqual(next[0], tasks[0])
})

test('applyPatch rejects an unknown task', () => {
  assert.throws(() => applyPatch([t('a', 'pending')], 'zz', { status: 'running' }))
})

test('isFinished is true only when nothing is pending or running', () => {
  assert.ok(isFinished([t('a', 'done'), t('b', 'failed'), t('c', 'skipped')]))
  assert.ok(!isFinished([t('a', 'done'), t('b', 'running')]))
  assert.ok(!isFinished([t('a', 'pending')]))
})
